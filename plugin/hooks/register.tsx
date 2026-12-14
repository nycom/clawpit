import { atom, read, update } from 'claude-code'
import type { ConfigValue, EngineInterface, Register, RenderElement, RenderInput, SessionRateLimit, Timer } from 'claude-code'
import type { BgRow, Offer, SavvyNeed, SavvyRun, Settle, Stats, TestStat, Ui } from '../types'
import { backgroundOf, bgVisible, crewOf, isActiveBg, needOf } from './model'
import { needArmed, pickLoops } from './loops'
import { moving, nextSize, parseSize, settle } from './panel/fold'
import { compactState, panelTree, type PanelView } from './panel/draw'
import type { El } from './draw'
import { benchTree, paneTree, type PaneView } from './pane/draw'
import { emptyFacts, isEdit, linesOf, onThink, onTool, type Facts } from './track/activity'
import { diff, toolLine, type Logs } from './track/steplog'
import { parseTests } from './track/tests'
import { STAGES, estimate, keysOf, record, usually, type History } from './track/eta'
import { emptyTurn, IDLE_ARM_MS, isArmed, onComplete, onCost, onLines, onStart, tokensOf, type TurnState } from './track/turn'
import { paceOf } from './track/pace'
import { afterCompaction, contextOf, pushTurn, usedOf, type CtxInput } from './track/context'
import { codeOf } from './track/code'
import { clip, oneLine } from './text'
import { MOTION } from './tokens'
import { OFFER_FROM, OFFER_NOTE, listFailed, notSavedOf, offersOf, questionsOf, resultOf, writesOf, type Answer } from './setup'
import { faultsOf } from './faults'
import { contractReader } from './contract'
import { readingsFor, readingsOf } from './readings'

// Wiring only: the atoms, the observers that feed the trackers, the render hooks, the Client presses, and `view`.

const PANE_ID = 'clawpit-agents'
// Started again at each load (register), so a reload counts and logs afresh.
let caught = faultsOf('clawpit')
let savvyContract = contractReader()
const fault = (site: string, err: unknown) => caught.fault(site, err)
const unlessAbsent = (site: string, err: unknown) => caught.unlessAbsent(site, err)
const UI0: Ui = { size: 'full', open: null, shut: ['ended'], paneOpen: false }
const STATS0: Stats = { context: null, limits: [], turn: null, tests: null, session: emptyTurn().session, code: null }

const takeover = atom({ plugin: 'clawpit', key: 'takeover' } as const, false)
const stats = atom({ plugin: 'clawpit', key: 'stats' } as const, STATS0)
const ui = atom({ plugin: 'clawpit', key: 'ui' } as const, UI0)
const tick = atom({ plugin: 'clawpit', key: 'tick' } as const, 0)
const idleSince = atom({ plugin: 'clawpit', key: 'idleSince' } as const, null)
// The per-turn readings, written beside the stats: $.state outlives a plugin reload, module memory does not.
const readings = atom({ plugin: 'clawpit', key: 'readings' } as const, null)
const flow = atom({ plugin: 'savvy-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'savvy-progress', key: 'agents' } as const, [])
const need = atom({ plugin: 'savvy-progress', key: 'need' } as const, null)
const stages = atom({ plugin: 'savvy-progress', key: 'stages' } as const, [])
const background = atom({ plugin: 'savvy-progress', key: 'background' } as const, [])

// The stage words savvy publishes (the part before "="); anything but a non-empty list of strings falls back to STAGES (a non-string throws in split).
const stageWords = async ($: EngineInterface): Promise<readonly string[]> => {
  try {
    const v = await read($, stages)
    return Array.isArray(v) && v.length > 0 ? v.map(x => x.split('=')[0] ?? '') : STAGES
  } catch (err) { fault('stage words', err); return STAGES }
}

// Module memory: facts that change per tool call never touch an atom; the tick repaints them.
// Per conversation: a reset (session.start, /clear, /resume) replaces the whole object, so a field added here cannot outlive one.
type Mem = {
  facts: Facts
  logs: Logs
  seen: SavvyRun[]                                // savvy's agents as last written, for the step-log diff
  parents: Record<string, string>
  spawns: Record<string, { type: string; model: string; description: string }>
  history: History
  recorded: Set<string>                           // agents whose first turn has ended
  turn: TurnState
  tests: TestStat | null
  ctx: CtxInput
  ctxHistory: number[]
  limits: SessionRateLimit[]
  settles: Record<string, Settle>
  planSince: number | null                        // when the plan bar first showed
  needShown: boolean                              // savvy's need atom holds a need: its age reads in minutes
  bgShown: boolean                                // a background row reads a clock in minutes: running, or a wakeup's countdown
  stopped: Map<string, number>                    // background ids stopped from the pane, with the start they were stopped at
  promptAt: number                                // the person's last prompt: a failed background row shows until the next one
  compactSent: boolean                            // the chip's /compact waits to run: a press sends nothing
  compacted: boolean                              // a compaction stands, and no real count or own prompt since: a press sends nothing
  compactFailed: string | null                    // why the chip's last /compact failed or was skipped, until a retry, a changed reading or a compaction
  stopping: Set<string>                           // background row hashes whose Stop call is running
  bgLatest: BgRow[]                               // savvy's background rows as its last write, from the observer or boot
  ticker: Timer | null
  period: number
  wake: Timer | null
  needWake: Timer | null                          // a redraw when the session need's own beat window ends
  restore: boolean                                // this load has not taken the kept readings back yet; a reset drops them
  paneAsked: boolean                              // the pane opened by itself this session
  benchReg: Promise<unknown> | null
  setupReg: Promise<unknown> | null
  bench: { count: number; eased: boolean } | null
  offers: Offer[]                                 // the /config rows still to ask about once; the pane shows the first
  showCost: boolean                               // false when the savvy-progress showCost row reads false; a missing row shows
  hour12: boolean                                 // clock times in 12 h: Claude Code's timeFormat row, else the OS locale's hour cycle
  savvyRows: boolean                              // /config lists a savvy-progress row; true until the list says otherwise
  refused: Set<string>                            // keys a write was refused for, kept in the store as offerRefused:<key>
}
export const fresh = (): Mem => ({
  facts: emptyFacts(), logs: {}, seen: [], parents: {}, spawns: {}, history: {}, recorded: new Set(), turn: emptyTurn(), tests: null,
  ctx: {}, ctxHistory: [], limits: [], settles: {}, planSince: null, needShown: false, bgShown: false, stopped: new Map(), promptAt: 0, compactSent: false, compacted: false, compactFailed: null,
  stopping: new Set(), bgLatest: [], ticker: null, period: 0, wake: null, needWake: null, restore: false, paneAsked: false, benchReg: null, setupReg: null,
  bench: null, offers: [], showCost: true, hour12: false, savvyRows: true, refused: new Set(),
})
let mem = fresh()
// Outside the object: boot sets `booted` and a reset clears it, `gen` counts resets, register sets the two settings.
let booted: Promise<void> | null = null
let gen = 0                                     // counts resets: a restore read across one is dropped
let started = false                             // this load has had a session.start: a reload delivers one to the new load too
let benchOn = false                             // the `bench` setting, read at each load: /clawpit-bench is registered
let animations = true                           // the `animations` setting, read at each load: off draws nothing that moves

// The engine blanks Clients past 100,000 characters; one bench crab's props are about 1,750.
const BENCH_MAX = 48

export const reset = () => { mem.ticker?.cancel(); mem.wake?.cancel(); mem.needWake?.cancel(); mem = fresh(); booted = null; gen++ }
// What a test reads to check a reset, and only that; `reset` is exported for that test too.
export const memory = (): Mem => mem

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)) || 'no reason given'
const usdOf = (u: { cost?: { usd: number } }) => u.cost?.usd ?? null
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id])

const statsOf = (now: number, code: Stats['code']): Stats =>
  ({ context: contextOf(mem.ctx, mem.ctxHistory), limits: paceOf(mem.limits, now), turn: mem.turn.turn, tests: mem.tests, session: mem.turn.session, code })

const takeUsage = (u: { context: CtxInput; rateLimits: SessionRateLimit[]; cost?: { usd: number } }) => {
  const was = mem.ctx
  mem.ctx = { percent: u.context.percent, tokens: u.context.tokens, window: u.context.window, breakdown: u.context.breakdown }
  // A failed compact shows until the reading changes.
  if (mem.ctx.percent !== was.percent || usedOf(mem.ctx) !== usedOf(was)) mem.compactFailed = null
  // A real count comes only from a response after the compaction: the window has refilled.
  if (u.context.tokens !== undefined) mem.compacted = false
  mem.limits = u.rateLimits
  mem.turn = onCost(mem.turn, usdOf(u))
}

// The usage figures the panel draws. A measure that names only others (promptCache moves on nearly every request since
// 2.1.333) reads nothing; one with no list reads everything.
const DRAWN: readonly string[] = ['context', 'rateLimits', 'cost']

// A reset drops the kept readings at once, so a reload before the next stats write cannot take them back.
const clearReadings = async ($: EngineInterface) => { try { await update($, readings, () => null) } catch (err) { fault('reset: readings', err) } }

const writeStats = async ($: EngineInterface) => {
  const v = statsOf(await $.clock.now(), null)
  await update($, stats, () => v)
  // A failed readings write costs only the next reload's figures, so it must not stop the tick that follows a stats write.
  try { await writeReadings($) } catch (err) { fault('readings write', err) }
}
const measure = async ($: EngineInterface) => { await boot($); takeUsage(await $.session.usage({ breakdown: 'summary' })); await writeStats($); await retick($) }
const writeReadings = async ($: EngineInterface) => {
  const sid = await $.session.id(), n = await promptsOf($)
  await update($, readings, () => readingsFor(sid, n, mem.turn, mem.tests, mem.ctxHistory, mem.logs, mem.seen))
}
// The engine's count of the session's prompts; -1 where it cannot say, so a write and a reload that both cannot still match.
const promptsOf = async ($: EngineInterface) => { try { return await $.session.turns() } catch { return -1 } }

// The tick (design §4): 1 Hz while a main turn or an agent runs; once a minute while tests, a limit, an armed failed run or a session need is shown.
// shortcut: "on screen" is read as "present"; the render hooks know the fitted columns, so pass them in if idle minute ticks show up.
const periodOf = (now: number) =>
  mem.turn.turn || mem.seen.some(r => r.status === 'running') ? 1000
    : mem.tests || paceOf(mem.limits, now).length || (isArmed(mem.turn, now) && mem.seen.some(r => r.status === 'failed' && r.heldDone)) || mem.needShown || mem.bgShown ? 60_000 : 0

const writeTick = async ($: EngineInterface) => {
  try { const at = await $.clock.now(); await update($, tick, () => at); await retick($) } catch (err) { fault('tick', err) }
}

const retick = async ($: EngineInterface) => {
  const p = periodOf(await $.clock.now())
  if (p === mem.period) return
  mem.ticker?.cancel()
  mem.period = p
  mem.ticker = p ? $.clock.every(p, () => void writeTick($)) : null
}

const recordEta = async ($: EngineInterface, id: string, ms: number) => {
  const run = (await read($, agents)).find(r => r.agentId === id || r.id === id) ?? mem.spawns[id]
  if (!run) return
  const keys = keysOf(run.type, run.model, run.description, await stageWords($))
  mem.history = record(mem.history, keys, ms)
  for (const k of keys) await $.store.set(`eta:${k}`, mem.history[k])
}

const loadStore = async ($: EngineInterface) => {
  const size = parseSize(await $.store.get('size'))
  await update($, ui, () => ({ ...UI0, size }))
  for (const k of await $.store.keys()) {
    if (k.startsWith('offerRefused:')) mem.refused.add(k.slice(13))
    if (!k.startsWith('eta:')) continue
    const v = await $.store.get(k)
    if (Array.isArray(v)) mem.history[k.slice(4)] = v.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(-20)
  }
}

// The locale's hour cycle, for timeFormat "auto" or no row; anything unreadable is 24 h.
const localeHour12 = () => {
  try { const c = Intl.DateTimeFormat().resolvedOptions().hourCycle; return c === 'h11' || c === 'h12' } catch { return false }
}
// The setup offers from the /config list; an older CLI has no $.config, so nothing is offered. The timeFormat row is read here
// too, once per list, never per render.
const readOffers = async ($: EngineInterface) => {
  try {
    const rows = await $.config.list()
    mem.showCost = rows.find(r => r.key === 'savvy-progress.showCost')?.value !== false
    mem.savvyRows = rows.some(r => r.key.startsWith('savvy-progress.'))
    const tf = rows.find(r => r.key === 'timeFormat')?.value
    mem.hour12 = tf === '12-hour' ? true : tf === '24-hour' ? false : localeHour12()
    mem.offers = offersOf(rows.filter(r => !mem.refused.has(r.key)))
  } catch (err) { unlessAbsent('config list', err); mem.offers = []; mem.showCost = true; mem.hour12 = localeHour12(); mem.savvyRows = true }
}

// A Yes or No press on the offer shown: written as if in /config. A refused or rejected write is said once and not asked again.
let answering = false
const answer = async ($: EngineInterface, yes: boolean) => {
  const o = mem.offers[0]
  if (!o || answering) return
  answering = true
  try { await saveOffer($, o, yes) } finally { answering = false }
}
const saveOffer = async ($: EngineInterface, o: Offer, yes: boolean) => {
  mem.offers = mem.offers.slice(1)
  let deny: string | undefined
  try { ({ deny } = await $.config.set({ key: o.key, value: yes ? o.yes : o.no })) } catch (err) { deny = err instanceof Error ? err.message : String(err) }
  if (deny !== undefined) { mem.refused.add(o.key); await $.store.set(`offerRefused:${o.key}`, true) }
  await readOffers($)
  await writeTick($)
  $.ui.toast(deny === undefined ? `Saved. Change it any time in /config.${yes && OFFER_NOTE[o.key] ? ` ${OFFER_NOTE[o.key]}` : ''}` : `Not saved: ${clip(oneLine(deny), 200)}`)
}

// savvy-progress stands its band down on the desktop surface while this is true and keeps drawing on every other surface.
// Its panel auto-open stands down session-wide (known limit): a terminal on the same session gets no auto-open either.
// Every session but a terminal, VS Code or mobile one with no desktop takes over: a session one session starts runs with
// no surface until the desktop attaches, often after its first agent, and by then savvy would have opened its own pane
// (LOCKED.md, "Takeover outside the terminal"). VS Code and mobile keep savvy's pane: clawpit's draws nothing there.
// Written only when not yet true, so the repaint it causes schedules nothing more: no render loop.
const takesOver = (surfaces: readonly (string | null)[]) => surfaces.includes('desktop') || !surfaces.some(s => s === 'terminal' || s === 'vscode' || s === 'mobile')
const takeOver = async ($: EngineInterface) => {
  try { if ((await read($, takeover)) !== true) await update($, takeover, () => true) } catch (err) { fault('takeover', err) }
}

// savvy's background rows, read the way `need` is: an older savvy writes none, so missing reads as none.
const bgRows = async ($: EngineInterface): Promise<BgRow[]> => {
  try { return backgroundOf(await read($, background)) } catch (err) { fault('background read', err); return [] }
}
// From an observer or a press, never a render: a stop counts only while its row lives at the start it was stopped at, and
// the minute tick runs while a shown row reads a clock (a cron shows its schedule, no clock).
const takeBackground = (rows: BgRow[]) => {
  mem.bgLatest = rows
  mem.stopped = new Map([...mem.stopped].filter(([id, at]) => rows.some(r => r.id === id && isActiveBg(r) && r.startedAt === at)))
  mem.bgShown = bgVisible(rows, mem.stopped, mem.promptAt).some(r => r.state === 'running' || (r.state === 'scheduled' && r.nextAt !== undefined))
}

// One press stops it, no confirmation, as savvy's own Stop does: TaskStop for a shell or a monitor, CronDelete for a cron,
// ScheduleWakeup's stop for a wakeup (which ends every wakeup). The hash is matched against the rows shown now, so a list
// that moved since the drawing can never stop another task. A deny or an error is toasted and the row stays, except the
// engine's answer that the task is already gone, which counts as stopped. On success the row hides here at once: savvy marks a
// shell, monitor or cron ended only at its own reconcile. A press while its stop runs does nothing.
// Already gone, in Claude Code 2.1.330's words: TaskStop "No task found with ID: …" (hints may follow) or "Task … is not running
// (status: completed|failed|killed)", CronDelete "No scheduled job with id '…'". The desktop app wraps them in <tool_use_error>.
const GONE = /^(?:<tool_use_error>)?(No (task found|scheduled job) with id\b|Task .+ is not running \(status: (completed|failed|killed)\))/i
const stopBackground = async ($: EngineInterface, h: string) => {
  if (mem.stopping.has(h)) return
  mem.stopping.add(h)
  try { await stopOne($, h) } finally { mem.stopping.delete(h) }
}
const stopOne = async ($: EngineInterface, h: string) => {
  const t = bgVisible(await bgRows($), mem.stopped, mem.promptAt).find(r => r.h === h && isActiveBg(r))
  if (!t) return
  const consent = `The user pressed Stop on the background ${t.kind} "${clip(t.title, 80)}" in the Agents pane.`
  const call = t.kind === 'cron' ? { tool: 'CronDelete', id: t.id } : t.kind === 'wakeup' ? { tool: 'ScheduleWakeup', stop: true } : { tool: 'TaskStop', task_id: t.id }
  try {
    const r = await $.tool.call({ ...call, consent } as never)
    if (r.deny !== undefined) { $.ui.toast(`Couldn't stop ${t.title}: ${clip(oneLine(r.deny), 200)}`); return }
    if (r.isError) throw new Error(r.text ?? str(r.result))
  } catch (err) {
    const why = oneLine(err instanceof Error ? err.message : String(err))
    // Already gone (it ended, or was stopped elsewhere) is the result Stop wanted: the row hides, no toast.
    if (!GONE.test(why)) { $.ui.toast(`Couldn't stop ${t.title}: ${clip(why, 200)}`); return }
  }
  // The rows as savvy last wrote them, from the observer: it may have written while the call ran, and a read here still
  // can return the list from before the call (seen under the test engine).
  const rows = mem.bgLatest
  mem.stopped.set(t.id, t.startedAt)
  if (t.kind === 'wakeup') for (const r of rows) if (r.kind === 'wakeup' && isActiveBg(r)) mem.stopped.set(r.id, r.startedAt)
  takeBackground(rows)
  await writeTick($)
}

// Once per plugin load: a reload's session.start can come after other observers, so the first observer runs it there.
const boot = ($: EngineInterface) => (booted ??= (async () => {
  try { if (takesOver(await $.session.surfaces())) await takeOver($) } catch (err) { unlessAbsent('boot: surfaces', err) }
  try { await loadStore($) } catch (err) { fault('boot: store', err) }
  await readOffers($)
  // The engine's record of panes outlives a reload; module memory and the ui atom's paneOpen do not.
  try { if ((await $.ui.panes()).some(p => p.id === PANE_ID)) await update($, ui, u => ({ ...u, paneOpen: true })) } catch (err) { unlessAbsent('boot: panes', err) }
  try { const v = await read($, agents); mem.seen = Array.isArray(v) ? v : [] } catch (err) { fault('boot: agents', err) }
  if (mem.restore) {
    mem.restore = false
    const g = gen
    try {
      const r = readingsOf(await read($, readings)), sid = await $.session.id(), n = await promptsOf($)
      if (r && g === gen && r.session === sid && r.turns === n) ({ turn: mem.turn, tests: mem.tests, ctxHistory: mem.ctxHistory, logs: mem.logs } = r)
    } catch (err) { fault('boot: readings', err) }
  }
  try { takeUsage(await $.session.usage({ breakdown: 'summary' })); await writeStats($) } catch (err) { fault('boot: usage', err) }
  try { const n = needOf(await read($, need)); mem.needShown = !!n } catch (err) { fault('boot: need', err) }
  takeBackground(await bgRows($))
  try { await retick($) } catch (err) { fault('boot: tick', err) }
  try { await benchUp($) } catch (err) { fault('boot: bench', err) }
  try { await setupUp($) } catch (err) { fault('boot: setup', err) }
  // Not awaited: the write runs the config.set observer, which waits for this boot.
  void applyPending($).catch(err => fault('setup: pending', err))
})())

// Once per load and session, only with the `bench` setting on. The panel's render calls it too: after /reload-plugins
// the panel can redraw before any observer runs.
const benchUp = ($: EngineInterface) => benchOn ? (mem.benchReg ??= $.command.register({
  name: 'clawpit-bench', description: 'Draws n walking crabs in the Agents pane, past the loop budget; 0 restores it.', argumentHint: '<n> [eased]',
}).catch(err => fault('bench register', err))) : undefined

// Always registered at boot, like benchUp: a registered command is not in the model's context.
const setupUp = ($: EngineInterface) => (mem.setupReg ??= $.command.register({
  name: 'clawpit-setup', description: 'Set up clawpit and savvy-progress',
}).catch(err => fault('setup register', err)))

// Writes clawpit's own keys one by one. Writing one reloads clawpit and may end the running handler, so what is left
// is stored first and applied at the next boot.
const writeOwn = async ($: EngineInterface, list: { key: string; value: ConfigValue }[], notSaved: string[] = []) => {
  let saved = 0
  for (const [i, w] of list.entries()) {
    await $.store.set('setupPending', list.slice(i + 1))
    if (await writeOne($, w, 'setup: own write', notSaved)) saved += 1
  }
  await $.store.delete('setupPending')
  return saved
}

// One setup write: true when saved. A refused or failed one is named with its reason in `notSaved`; a throw is also a caught error.
const writeOne = async ($: EngineInterface, w: { key: string; value: ConfigValue }, site: string, notSaved: string[]) => {
  let deny: unknown
  try { ({ deny } = await $.config.set(w)) } catch (err) { fault(site, err); deny = err }
  if (deny !== undefined) notSaved.push(notSavedOf(w.key, deny))
  return deny === undefined
}

// Answers a reload cut short: only the ones whose row still differs are written, so the reload loop cannot start.
const applyPending = async ($: EngineInterface) => {
  const left = await $.store.get('setupPending')
  if (!Array.isArray(left) || !left.length) return
  const rows = await $.config.list()
  const pending: Answer[] = left.flatMap(w => { const r = rows.find(x => x.key === w?.key); return r ? [{ key: r.key, value: w.value, was: r.value }] : [] })
  await writeOwn($, writesOf(pending))
}

// The pure tree is rebuilt with the surface's own elements: the engine refuses a plain Svg's `key` prop, and
// loads a surface module only from a <Client> written here with a literal path.
const liveOf = ($: EngineInterface, e: Extract<RenderInput, { surface: 'desktop' }>) => {
  const table = $.ui.resolve(e), { Client } = table
  const has = (k: string): k is keyof typeof table => Object.hasOwn(table, k)
  const live = (n: El): RenderElement => {
    const p = n.props ?? {}
    if (n.type === 'Client') return <Client key={String(p.key)} module="./client/image.tsx" props={p.props} />
    if (!has(n.type)) throw new Error(`no ${n.type} element on this surface`)
    const tag: (props: never) => RenderElement = table[n.type]
    const el = h(tag, p, ...(n.children ?? []).map(c => typeof c === 'string' ? c : live(c)))
    if (el == null || typeof el === 'string') throw new Error(`${n.type} drew no element`)
    return el
  }
  return live
}

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE_ID, title: 'Agents' })

// Jump in: an agent that waits on you is named in the prompt, at the cursor, once. The engine gives a plugin no way
// to focus the prompt box ($.ui.focus reaches only the plugin's own sites), so the person clicks into it.
const jumpIn = async ($: EngineInterface, id: string) => {
  const r = (await read($, agents)).find(x => x.id === id)
  if (!r?.blocked || r.status !== 'running') return
  const mention = `@${clip(oneLine(r.description), 60)}`
  if (!(await $.prompt.read()).text.includes(mention)) await $.prompt.fill({ text: `${mention} `, mode: 'insert' })
}

// Plain Box and Text data, so it cannot fail the way the drawing did.
const failedLine = (kind: string): RenderElement => ({
  type: 'Box', props: { key: 'clawpit-failed', flexDirection: 'column' },
  children: [{ type: 'Text', props: {}, children: [`clawpit could not draw this panel: ${kind}`] }],
})

export const register: Register = (on, options) => {
  caught = faultsOf('clawpit')
  savvyContract = contractReader()
  mem.restore = true
  started = false
  benchOn = options.bench === true
  animations = options.animations !== false
  // A reload delivers session.start to the new load as well, in the same session: the first one of a load leaves the
  // kept readings for boot to weigh (same session, no prompt since), a later one starts a conversation and drops them.
  on('session.start', async ($, e, next) => {
    const out = await next(e)
    const first = !started
    started = true
    reset()
    if (first) mem.restore = true
    else await clearReadings($)
    if (takesOver([e.surface])) await takeOver($)
    await boot($)
    return out
  })

  // A /clear or a /resume swaps the conversation and fires no session.start: the readings start over as at a session start.
  // A compaction, a start-up and a branch keep them. Not the conversation-swap event: /btw, /rewind and a plan swap raise that too.
  on('classic.SessionStart', async ($, e, next) => {
    const out = await next(e)
    if (e.source === 'clear' || e.source === 'resume') {
      reset()
      await clearReadings($)
      try { await boot($) } catch (err) { fault('session swap', err) }
    }
    return out
  })

  on('session.attach', { surface: 'desktop' }, async ($, e, next) => {
    const out = await next(e)
    await takeOver($)
    return out
  })

  // Booted before `next(e)`: savvy's progress tool and spawn auto-open read takeover beneath it.
  on('tool.call', async ($, e, next) => {
    await boot($)
    const out = await next(e)
    try {
      const at = await $.clock.now()
      const isError = out.deny !== undefined || out.isError === true
      mem.facts = onTool(mem.facts, { tool: e.tool, agentId: e.agentId, input: e as Record<string, unknown>, result: out.result, isError, at })
      const act = e.agentId ? mem.facts.activity[e.agentId] : undefined
      // A denied call never ran, so it is not logged.
      if (e.agentId && act && out.deny === undefined) mem.logs = toolLine(mem.logs, e.agentId, act)
      if (!isError) mem.turn = onLines(mem.turn, linesOf(e.tool, out.result))
      const r = (out.result ?? {}) as { stdout?: unknown; stderr?: unknown }
      const t = e.tool === 'Bash' ? parseTests(str((e as { command?: unknown }).command), str(r.stdout), str(r.stderr), at) : null
      const before = mem.tests
      if (t) mem.tests = t
      else if (isEdit(e.tool) && !isError) mem.tests = null
      if (mem.tests !== before) await retick($)
      // Awaited into a local first: `turn` is read only after the await, so a hook that ran meanwhile is not undone.
      if (e.agentId === undefined) { const usd = usdOf(await $.session.usage()); mem.turn = onCost(mem.turn, usd) }
    } catch (err) { fault('tool.call', err) }
    return out
  })

  on('agent.spawn', async ($, e, next) => {
    await boot($)
    const out = await next(e)
    try {
      if (out.deny === undefined) {
        const id = out.agentId ?? e.tool_use_id
        if (e.parentAgentId) mem.parents = { ...mem.parents, [id]: e.parentAgentId }
        mem.spawns[id] = { type: e.subagentType, model: out.model, description: e.description }
        if (e.resume) mem.recorded.add(id)
        // Once per session, on its first agent, in every session that takes over; after that only the open press.
        // The store keeps the session it opened for, so a reload mid-session does not open it again.
        if (!mem.paneAsked && (await read($, takeover)) === true) {
          mem.paneAsked = true
          const sid = await $.session.id()
          if ((await $.store.get('paneAutoOpenedFor')) !== sid) { await openPane($); await $.store.set('paneAutoOpenedFor', sid) }
        }
      }
    } catch (err) { fault('agent.spawn', err) }
    return out
  })

  on('turn.start', async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      if (e.agentId === undefined) {
        let usd = mem.turn.session.costUsd
        try { usd = usdOf(await $.session.usage()) } catch (err) { fault('turn.start: usage', err) }
        const at = await $.clock.now()
        mem.turn = onStart(mem.turn, at, usd)
        mem.wake?.cancel(); mem.wake = null
        await update($, idleSince, () => null)
        await writeStats($)
        await retick($)
      }
    } catch (err) { fault('turn.start', err) }
    return out
  })

  // `think` is the model's turn before any tool of the step runs, so it is set as the step starts.
  on('turn.step', async function* ($, e, next) {
    try { await boot($); const at = await $.clock.now(); mem.facts = onThink(mem.facts, e.agentId, at) } catch (err) { fault('turn.step', err) }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      const at = await $.clock.now()
      const tokens = tokensOf(e.usage)
      if (e.agentId === undefined) {
        let usd = mem.turn.session.costUsd
        try { usd = usdOf(await $.session.usage()) } catch (err) { fault('turn.complete: usage', err) }
        // Real counts only: an estimate among them would make one growth step out of two different measures.
        if (mem.ctx.breakdown && mem.ctx.tokens !== undefined) mem.ctxHistory = pushTurn(mem.ctxHistory, usedOf(mem.ctx)!)
        mem.turn = onComplete(mem.turn, { isMain: true, durationMs: e.durationMs, tokens }, at, usd)
        mem.wake?.cancel()
        mem.wake = $.clock.after(IDLE_ARM_MS, () => void writeTick($))
        await update($, idleSince, () => at)
        await writeStats($)
        await retick($)
      } else {
        mem.turn = onComplete(mem.turn, { isMain: false, durationMs: e.durationMs, tokens }, at, null)
        // Only an agent's first run counts: a resumed, failed or aborted one records nothing.
        if (!mem.recorded.has(e.agentId)) { mem.recorded.add(e.agentId); if (e.reason === 'answer') await recordEta($, e.agentId, e.durationMs) }
      }
    } catch (err) { fault('turn.complete', err) }
    return out
  })

  on('session.measure', async ($, e, next) => {
    const out = await next(e)
    if (e.changed && !e.changed.some(k => DRAWN.includes(k))) return out
    try { await measure($) } catch (err) { fault('session.measure', err) }
    return out
  })

  // A compaction empties the window, and no measure follows before the next response. The engine installs it only after
  // this returns, so a usage read here sees the old window: the reading comes from the compaction's own size after.
  // shortcut: a compaction that reports no size (a hook answered for core) keeps the old reading until the next read.
  on('session.compact', async ($, e, next) => {
    const out = await next(e)
    if (e.agentId !== undefined || e.trigger === 'precompute') return out
    mem.compactSent = false
    mem.compacted = out.messages !== undefined
    // A /compact that was skipped or refused shows on the chip; one that stands clears it.
    const skipped = (out as { skip?: unknown }).skip
    if (mem.compacted) mem.compactFailed = null
    else if (e.trigger === 'manual' && skipped !== undefined) mem.compactFailed = String(skipped) || 'skipped'
    const after = out.messages ? out.tokensAfter : undefined
    if (after === undefined) { await writeTick($); return out }
    try { await boot($); mem.ctx = afterCompaction(mem.ctx, after); await writeStats($); await retick($) } catch (err) { fault('session.compact', err) }
    return out
  })

  // The engine hands every write of savvy's agents atom to this observer, in order, so no step is lost to a coalesced render.
  on('state.set', { plugin: 'savvy-progress', key: 'agents' }, async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      if (out.value?.isSet && Array.isArray(e.value)) {
        const at = await $.clock.now()
        mem.logs = diff(mem.logs, mem.seen, e.value, mem.parents, at)
        mem.seen = e.value
        await retick($)
      }
    } catch (err) { fault('agents observer', err) }
    return out
  })

  // savvy's session need: the minute tick runs while it is set, started from this observer's `$`, never a render's.
  on('state.set', { plugin: 'savvy-progress', key: 'need' }, async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      if (out.value?.isSet) {
        const n = needOf(e.value), now = await $.clock.now()
        mem.needShown = !!n
        // An agent's need redraws on the 1 Hz tick of its running agent; the session's needs this wake to go still on time.
        mem.needWake?.cancel()
        mem.needWake = n && n.since + IDLE_ARM_MS > now ? $.clock.after(n.since + IDLE_ARM_MS - now, () => void writeTick($)) : null
        await retick($)
      }
    } catch (err) { fault('need observer', err) }
    return out
  })

  on('state.set', { plugin: 'savvy-progress', key: 'background' }, async ($, e, next) => {
    const out = await next(e)
    try { await boot($); if (out.value?.isSet) { takeBackground(backgroundOf(e.value)); await retick($) } } catch (err) { fault('background observer', err) }
    return out
  })

  // The person's own prompt, typed or from the phone (savvy's set), ends the failed background rows' showing; notifications,
  // schedules and peers do not. After a reload it is 0, so a row that failed before it shows again until the next prompt.
  on('prompt.submit', async ($, e, next) => {
    try {
      if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
        await boot($)
        const was = mem.promptAt, rows = await bgRows($)
        // Read the time first: `mem` is taken where the assignment starts, and a reset during the await would swap it.
        const at = await $.clock.now()
        mem.promptAt = at
        const stood = mem.compacted
        mem.compacted = false
        takeBackground(rows)
        if (stood || rows.some(r => r.state === 'failed' && (r.endedAt ?? r.startedAt) > was)) await writeTick($)
      }
    } catch (err) { fault('prompt.submit', err) }
    return next(e)
  })

  // A row changed in /config: a setup offer for it goes (a plugin's key is `<plugin>.<field>`). clawpit's own writes skip this hook, so `answer` reads the list itself.
  on('config.set', async ($, e, next) => {
    const out = await next(e)
    // timeFormat is Claude Code's own row: read again so clock times follow it from the next render.
    try { await boot($); if (out.deny === undefined && (OFFER_FROM.includes(e.key.split('.')[0] ?? '') || e.key === 'timeFormat')) { await readOffers($); await writeTick($) } } catch (err) { fault('config.set', err) }
    return out
  })

  // clawpit draws its own row only, never what `next(e)` returns; on desktop savvy's band stands down (takeover).
  // shortcut: vscode and mobile pass through like the terminal, and savvy draws its band there; draw clawpit there too if asked.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    void benchUp($)
    if (e.surface !== 'desktop' || e.props.hasSurvey) return next(e)
    return liveOf($, e)(panelTree((await view($, e.props.bodyColumns)).panel))
  }).catch((_$, _e, next) => { fault('panel render', next.error); return failedLine(next.error.kind) })

  // shortcut: vscode and mobile pass through like the terminal, as the panel does.
  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e, next) => {
    if (e.surface !== 'desktop') return next(e)
    if (mem.bench) return liveOf($, e)(benchTree(mem.bench.count, mem.bench.eased))
    return liveOf($, e)(paneTree((await view($, e.props.bodyColumns)).pane))
  }).catch((_$, _e, next) => { fault('pane render', next.error); return failedLine(next.error.kind) })

  // `/clawpit-bench <n> [eased]`: the pane draws n looping crabs until `/clawpit-bench 0`. Unregistered, it passes through.
  on('command.run', { command: 'clawpit-bench' }, async ($, e, next) => {
    if (!benchOn) return next(e)
    const [arg = '', mode] = e.args.trim().split(/\s+/), count = Number(arg)
    if (!/^\d+$/.test(arg) || count > BENCH_MAX || (mode !== undefined && mode !== 'eased'))
      return { text: `Usage: /clawpit-bench <n> [eased], n from 0 to ${BENCH_MAX}.` }
    mem.bench = count ? { count, eased: mode === 'eased' } : null
    if (mem.bench) await openPane($)
    $.ui.invalidate('ui.render')
    return { text: mem.bench ? `Bench: ${count} ${mem.bench.eased ? 'eased' : 'stepped'} crabs in the Agents pane.` : 'Bench off: the Agents pane is back.' }
  })

  // One Agents pane on the desktop: savvy-progress's /agents-info opens this pane there; `/agents-info savvy` opens
  // savvy's own (its ended background history, planned rows and /status line). No desktop attached: savvy's, as before.
  on('command.run', { command: 'agents-info' }, async ($, e, next) => {
    // Booted before `next(e)`, as for tool calls: savvy's demo reads takeover beneath this to keep its own pane shut.
    try { await boot($) } catch (err) { fault('agents-info: boot', err) }
    const args = (e.args ?? '').trim()
    let desktop = false
    try { desktop = (await $.session.surfaces()).includes('desktop') } catch (err) { fault('agents-info: surfaces', err) }
    // savvy's demo plays through its atoms, which this pane draws: savvy keeps its own pane shut under takeover, so this one opens.
    if (desktop && /^demo( fun)?$/i.test(args)) {
      const out = await next(e)
      try { await openPane($) } catch (err) { fault('agents-info: demo open', err) }
      return out
    }
    if (!desktop || (args !== '' && args !== 'open' && args !== 'savvy')) return next(e)
    if (args === 'savvy') return next({ ...e, args: 'open' })
    try { await openPane($) } catch (err) { fault('agents-info: open', err) }
    return { text: 'opened' }
  })

  // `/clawpit-setup`: one engine dialog per boolean or choice row, no model call. Answers are written at the end.
  on('command.run', { command: 'clawpit-setup' }, async ($, e, next) => {
    let rows
    try { rows = await $.config.list() } catch (err) { unlessAbsent('setup: config list', err); return { text: listFailed(err) } }
    const { asks, skipped, more } = questionsOf(rows)
    const answers: Answer[] = []
    for (const q of asks) {
      let said: string
      try { said = await $.ui.ask(q.question, { options: q.labels, header: q.header }) } catch (err) { if (err instanceof TypeError) return { text: listFailed(err) }; break }   // a missing $.ui.ask throws a TypeError; a dismissed dialog rejects
      const i = q.labels.indexOf(said), v = i >= 0 ? q.values[i] : q.all.find(o => typeof o === 'string' && o === said)   // typed Other text counts when it is an option value
      if (v !== undefined) answers.push({ key: q.key, value: v, was: q.was })
    }
    const writes = writesOf(answers), own = writes.filter(w => w.key.startsWith('clawpit.'))
    let saved = 0
    const notSaved: string[] = []
    for (const w of writes.filter(x => !own.includes(x))) if (await writeOne($, w, 'setup: savvy write', notSaved)) saved += 1
    // clawpit's own hooks do not see its own writes, so the offers are read again here.
    try { await readOffers($); await writeTick($) } catch (err) { fault('setup: offers', err) }
    saved += await writeOwn($, own, notSaved)
    return { text: resultOf({ saved, notSaved, skipped, more, faults: caught.summary() }) }
  })

  // paneOpen follows the pane itself. clawpit never closes it: the desktop leaves an emptied tile as a tab no one can close.
  on('ui.open', { id: PANE_ID }, async ($, e, next) => {
    const out = await next(e)
    try { if (out.value) await update($, ui, u => ({ ...u, paneOpen: true })) } catch (err) { fault('ui.open', err) }
    return out
  })

  on('ui.close', { id: PANE_ID }, async ($, e, next) => {
    const out = await next(e)
    try { await update($, ui, u => ({ ...u, paneOpen: false, more: [] })) } catch (err) { fault('ui.close', err) }
    return out
  })

  on('ui.message', async ($, e) => {
    try {
      const press = (e.data as { press?: unknown } | null)?.press
      if (typeof press !== 'string') return {}
      if (press === 'size') await $.store.set('size', (await update($, ui, u => ({ ...u, size: nextSize(u.size) }))).size)
      else if (press === 'open') await openPane($)
      else if (press.startsWith('open:') && press.length > 5) { const id = press.slice(5); await update($, ui, (u): Ui => ({ ...u, open: id, view: 'crew' })); await openPane($) }
      // Queued until the session is idle, so not awaited: the press answers at once, one command per press.
      // One /compact at a time, none over a compaction that stands; once it has run (installed by then), read the window again.
      else if (press === 'compact') {
        if (!mem.compactSent && !mem.compacted) {
          mem.compactSent = true
          mem.compactFailed = null
          void $.command.run({ command: press })
            .then(() => { mem.compactSent = false; return measure($) },
              err => { mem.compactSent = false; mem.compactFailed = reasonOf(err); fault('press: command', err); return writeTick($) })
            .catch(err => fault('press: compact reread', err))
          await writeTick($)   // the chip looks sent
        }
      }
      else if (press === 'usage' || press === 'context') void $.command.run({ command: press }).catch(err => fault('press: command', err))
      else if (press === 'ended') await update($, ui, u => ({ ...u, shut: toggle(u.shut, 'ended') }))
      else if (press.startsWith('row:') && press.length > 4) { const id = press.slice(4); await update($, ui, u => ({ ...u, open: u.open === id ? null : id })); await jumpIn($, id) }
      else if (press.startsWith('ask:') && press.length > 4) await jumpIn($, press.slice(4))
      else if (press === 'costs') { await update($, ui, (u): Ui => ({ ...u, view: 'costs' })); await openPane($) }
      else if (press === 'crew') await update($, ui, (u): Ui => ({ ...u, view: 'crew' }))
      else if (press === 'offer:yes' || press === 'offer:no') await answer($, press === 'offer:yes')
      else if (press.startsWith('kids:') && press.length > 5) { const id = press.slice(5); await update($, ui, u => ({ ...u, shut: toggle(u.shut, id) })) }
      else if (/^more:(need|failed|running|background|ended)$/.test(press)) { const name = press.slice(5); await update($, ui, u => (u.more?.includes(name) ? u : { ...u, more: [...(u.more ?? []), name] })) }
      else if (press.startsWith('stop:') && press.length > 5) await stopBackground($, press.slice(5))
    } catch (err) { fault('press', err) }
    return {}
  })
}

// The zone's offset from UTC in minutes at `now`; UTC when the platform cannot say.
const zoneOf = (now: number) => {
  try { const m = -new Date(now).getTimezoneOffset(); return Number.isFinite(m) ? m : 0 } catch { return 0 }
}

// savvy-progress writes its atom contract at boot since 1.6.0: written means savvy ran. The number is read (a newer one is
// logged once) but changes nothing yet: every atom read here is in contract 1. An unreadable atom says not written.
const contractWritten = async ($: EngineInterface) => {
  try {
    const got = await $.state.get({ plugin: 'savvy-progress', key: 'contract' } as const)
    if (got.version === 0) return false
    savvyContract(got.value); return true
  } catch (err) { fault('savvy contract', err); return false }
}

// With no contract written (savvy up to 1.5.0, or none), the fallback: savvy writes its stage words at boot, an empty list
// included, so one never written means no savvy ran; an older one that writes none still lists its settings. An unreadable
// atom or list says nothing is missing.
const savvyMissing = async ($: EngineInterface, contract: boolean) => {
  try { return !mem.savvyRows && !contract && (await $.state.get({ plugin: 'savvy-progress', key: 'stages' } as const)).version === 0 } catch (err) { fault('savvy missing', err); return false }
}

// Both surfaces from one read of the atoms and module memory, and one crew.
export const view = async ($: EngineInterface, bodyColumns: number): Promise<{ panel: PanelView; pane: PaneView }> => {
  const u = await read($, ui), f = await read($, flow), runs = await read($, agents)
  await read($, tick); await read($, stats)   // read only to subscribe the drawing to the repaints
  let code: Stats['code'] = null
  try { code = codeOf(await read($, { plugin: 'ponytail', key: 'band' } as const)) } catch (err) { fault('ponytail band', err) }
  // An older savvy-progress writes no need: missing reads as none.
  let n: SavvyNeed | null = null
  try { n = (await read($, need)) ?? null } catch (err) { fault('need read', err) }
  const now = await $.clock.now()
  const shownBg = bgVisible(await bgRows($), mem.stopped, mem.promptAt)
  const words = await stageWords($)
  const keys = (r: SavvyRun) => keysOf(r.type, r.model, r.description, words)
  const crew = crewOf({ flow: f, runs: Array.isArray(runs) ? runs : [], parents: mem.parents, activity: mem.facts.activity, logs: mem.logs, now,
    etaOf: (r, ms) => estimate(mem.history, keys(r), ms), usuallyOf: r => usually(mem.history, keys(r)), need: n, background: shownBg })
  const s = statsOf(now, code), busy = mem.turn.turn !== null, armed = isArmed(mem.turn, now)
  if (s.context) mem.settles.context = settle(mem.settles.context, s.context.pct, now)
  for (const l of s.limits) { const k = l.kind === 'five_hour' ? '5h' : '7d'; mem.settles[k] = settle(mem.settles[k], l.pct, now) }
  mem.planSince = crew.plan ? mem.planSince ?? now : null
  const loops = pickLoops(crew, u, busy, armed, animations, needArmed(crew, now, armed))
  return {
    panel: { stats: s, crew, ui: u, loops, busy, armed, bodyColumns, now, settles: animations ? moving(mem.settles, now) : {}, still: !animations,
      planGrow: animations && mem.planSince !== null && now - mem.planSince < MOTION.fillMs, ...(caught.summary() ? { faults: caught.summary()! } : {}),
      ...compactState(mem.compactSent, mem.compactFailed, mem.compacted) },
    pane: { crew, ui: u, loops, columns: bodyColumns, now, session: s.session, still: !animations, offer: mem.offers[0] ?? null, showCost: mem.showCost, background: shownBg, hour12: mem.hour12, offsetMin: zoneOf(now), savvyMissing: await savvyMissing($, await contractWritten($)) },
  }
}
