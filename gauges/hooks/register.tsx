import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, SessionRateLimit, Timer } from 'claude-code'
import type { Settle, Stats, TestStat, Ui } from '../types'
import { EMPTY_CREW, STILL } from './model'
import { moving, nextSize, parseSize, settle } from './panel/fold'
import { compactState, panelTree, type PanelView } from './panel/draw'
import type { El } from './draw'
import { isEdit, linesOf } from './track/activity'
import { parseTests } from './track/tests'
import { emptyTurn, onComplete, onCost, onLines, onStart, tokensOf } from './track/turn'
import { paceOf } from './track/pace'
import { afterCompaction, contextOf, pushTurn, usedOf, type CtxInput } from './track/context'
import { codeOf } from './track/code'
import { faultsOf } from './faults'

// clawpit's panel above the prompt, drawn alone: the gauges, no crew and no Agents pane. The drawing and the trackers
// are byte copies of clawpit's (scripts/sync-gauges.sh). This wiring is a hand-cut copy of clawpit's usage wiring in
// plugin/hooks/register.tsx, which nothing holds in sync: a fix there says in its PR whether this needs the same.

const PLUGIN = 'clawpit-gauges'
const UI0: Ui = { size: 'full', open: null, shut: [], paneOpen: false }
const STATS0: Stats = { context: null, limits: [], turn: null, tests: null, session: emptyTurn().session, code: null }

const stats = atom({ plugin: 'clawpit-gauges', key: 'stats' } as const, STATS0)
const ui = atom({ plugin: 'clawpit-gauges', key: 'ui' } as const, UI0)
const tick = atom({ plugin: 'clawpit-gauges', key: 'tick' } as const, 0)

// Module memory: what changes per tool call never touches an atom; the tick repaints it.
let turn = emptyTurn()
let tests: TestStat | null = null
let ctx: CtxInput = {}
let ctxHistory: number[] = []
let compactSent = false                        // the chip's /compact waits to run: a press sends nothing
let compacted = false                          // a compaction stands, and no real count or own prompt since: a press sends nothing
let compactFailed: string | null = null        // why the chip's last /compact failed or was skipped, until a retry, a changed reading or a compaction
let limits: SessionRateLimit[] = []
let settles: Record<string, Settle> = {}
let ticker: Timer | null = null
let period = 0
let booted: Promise<void> | null = null
let animations = true                           // the `animations` setting, read at each load: off draws nothing that moves
// Started again at each load (register), so a reload counts and logs afresh.
let caught = faultsOf('clawpit-gauges')
const fault = (site: string, err: unknown) => caught.fault(site, err)

const reset = () => {
  turn = emptyTurn(); tests = null; ctx = {}; ctxHistory = []; compactSent = false; compacted = false; compactFailed = null; limits = []; settles = {}
  ticker?.cancel(); ticker = null; period = 0
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)) || 'no reason given'
const usdOf = (u: { cost?: { usd: number } }) => u.cost?.usd ?? null
const str = (v: unknown) => (typeof v === 'string' ? v : '')

const statsOf = (now: number, code: Stats['code']): Stats =>
  ({ context: contextOf(ctx, ctxHistory), limits: paceOf(limits, now), turn: turn.turn, tests, session: turn.session, code })

const takeUsage = (u: { context: CtxInput; rateLimits: SessionRateLimit[]; cost?: { usd: number } }) => {
  const was = ctx
  ctx = { percent: u.context.percent, tokens: u.context.tokens, window: u.context.window, breakdown: u.context.breakdown }
  // A failed compact shows until the reading changes.
  if (ctx.percent !== was.percent || usedOf(ctx) !== usedOf(was)) compactFailed = null
  // A real count comes only from a response after the compaction: the window has refilled.
  if (u.context.tokens !== undefined) compacted = false
  limits = u.rateLimits
  turn = onCost(turn, usdOf(u))
}

// The usage figures the panel draws. A measure that names only others (promptCache moves on nearly every request since
// 2.1.333) reads nothing; one with no list reads everything.
const DRAWN: readonly string[] = ['context', 'rateLimits', 'cost']

const writeStats = async ($: EngineInterface) => { const v = statsOf(await $.clock.now(), null); await update($, stats, () => v) }
const measure = async ($: EngineInterface) => { await boot($); takeUsage(await $.session.usage({ breakdown: 'summary' })); await writeStats($); await retick($) }

// 1 Hz while a main turn runs; once a minute while a tests reading or a limit is shown (their ages, paces and reset
// times move); otherwise none, so nothing runs while idle.
const periodOf = (now: number) => (turn.turn ? 1000 : tests || paceOf(limits, now).length ? 60_000 : 0)

const writeTick = async ($: EngineInterface) => {
  try { const at = await $.clock.now(); await update($, tick, () => at); await retick($) } catch (err) { fault('tick', err) }
}

const retick = async ($: EngineInterface) => {
  const p = periodOf(await $.clock.now())
  if (p === period) return
  ticker?.cancel()
  period = p
  ticker = p ? $.clock.every(p, () => void writeTick($)) : null
}

// Once per plugin load: a reload's session.start can come after other observers, so the first observer runs it there.
const boot = ($: EngineInterface) => (booted ??= (async () => {
  try { const size = parseSize(await $.store.get('size')); await update($, ui, () => ({ ...UI0, size })) } catch (err) { fault('boot: store', err) }
  try { takeUsage(await $.session.usage({ breakdown: 'summary' })); await writeStats($) } catch (err) { fault('boot: usage', err) }
  try { await retick($) } catch (err) { fault('boot: tick', err) }
})())

// The pure tree is rebuilt with the surface's own elements; a surface module loads only from a <Client> written here.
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

const failedLine = (kind: string): RenderElement => ({
  type: 'Box', props: { key: 'clawpit-failed', flexDirection: 'column' },
  children: [{ type: 'Text', props: {}, children: [`clawpit-gauges could not draw this panel: ${kind}`] }],
})

export const register: Register = (on, options) => {
  caught = faultsOf('clawpit-gauges')
  animations = options.animations !== false
  on('session.start', async ($, e, next) => {
    const out = await next(e)
    reset()
    booted = null
    await boot($)
    return out
  })

  // A /clear or a /resume swaps the conversation and fires no session.start: the readings start over as at a session start.
  // A compaction, a start-up and a branch keep them. Not the conversation-swap event: /btw, /rewind and a plan swap raise that too.
  on('classic.SessionStart', async ($, e, next) => {
    const out = await next(e)
    if (e.source === 'clear' || e.source === 'resume') {
      reset()
      booted = null
      try { await boot($) } catch (err) { fault('session swap', err) }
    }
    return out
  })

  on('tool.call', async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      const isError = out.deny !== undefined || out.isError === true
      if (!isError) turn = onLines(turn, linesOf(e.tool, out.result))
      const r = (out.result ?? {}) as { stdout?: unknown; stderr?: unknown }
      const t = e.tool === 'Bash' ? parseTests(str((e as { command?: unknown }).command), str(r.stdout), str(r.stderr), await $.clock.now()) : null
      const before = tests
      if (t) tests = t
      else if (isEdit(e.tool) && !isError) tests = null
      if (tests !== before) await retick($)
      // Awaited into a local first: `turn` is read only after the await, so a hook that ran meanwhile is not undone.
      if (e.agentId === undefined) { const usd = usdOf(await $.session.usage()); turn = onCost(turn, usd) }
    } catch (err) { fault('tool.call', err) }
    return out
  })

  on('turn.start', async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      if (e.agentId === undefined) {
        let usd = turn.session.costUsd
        try { usd = usdOf(await $.session.usage()) } catch (err) { fault('turn.start: usage', err) }
        turn = onStart(turn, await $.clock.now(), usd)
        await writeStats($)
        await retick($)
      }
    } catch (err) { fault('turn.start', err) }
    return out
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    try {
      await boot($)
      const at = await $.clock.now()
      const tokens = tokensOf(e.usage)
      if (e.agentId === undefined) {
        let usd = turn.session.costUsd
        try { usd = usdOf(await $.session.usage()) } catch (err) { fault('turn.complete: usage', err) }
        // Real counts only: an estimate among them would make one growth step out of two different measures.
        if (ctx.breakdown && ctx.tokens !== undefined) ctxHistory = pushTurn(ctxHistory, usedOf(ctx)!)
        turn = onComplete(turn, { isMain: true, durationMs: e.durationMs, tokens }, at, usd)
        await writeStats($)
        await retick($)
      } else turn = onComplete(turn, { isMain: false, durationMs: e.durationMs, tokens }, at, null)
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
    compactSent = false
    compacted = out.messages !== undefined
    // A /compact that was skipped or refused shows on the chip; one that stands clears it.
    const skipped = (out as { skip?: unknown }).skip
    if (compacted) compactFailed = null
    else if (e.trigger === 'manual' && skipped !== undefined) compactFailed = String(skipped) || 'skipped'
    const after = out.messages ? out.tokensAfter : undefined
    if (after === undefined) { await writeTick($); return out }
    try { await boot($); ctx = afterCompaction(ctx, after); await writeStats($); await retick($) } catch (err) { fault('session.compact', err) }
    return out
  })

  // The person's own prompt, typed or from the phone, makes the compact chip send again.
  on('prompt.submit', async ($, e, next) => {
    if ((e.origin.kind === 'composer' || e.origin.kind === 'bridge') && compacted) { compacted = false; await writeTick($) }
    return next(e)
  })

  // Desktop only, as clawpit's panel; a survey holds the band.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'desktop' || e.props.hasSurvey) return next(e)
    return liveOf($, e)(panelTree(await view($, e.props.bodyColumns)))
  }).catch((_$, _e, next) => { fault('panel render', next.error); return failedLine(next.error.kind) })

  // With clawpit installed its own panel holds the gauges: this row steps out of the band whenever a clawpit row is in it.
  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) =>
    e.props.rows.some(r => r.plugin === 'clawpit')
      ? next({ ...e, props: { ...e.props, rows: e.props.rows.filter(r => r.plugin !== PLUGIN) } })
      : next(e))

  on('ui.message', async ($, e) => {
    try {
      const press = (e.data as { press?: unknown } | null)?.press
      if (press === 'size') await $.store.set('size', (await update($, ui, u => ({ ...u, size: nextSize(u.size) }))).size)
      // Queued until the session is idle, so not awaited: the press answers at once, one command per press.
      // One /compact at a time, none over a compaction that stands; once it has run (installed by then), read the window again.
      else if (press === 'compact') {
        if (!compactSent && !compacted) {
          compactSent = true
          compactFailed = null
          void $.command.run({ command: press })
            .then(() => { compactSent = false; return measure($) },
              err => { compactSent = false; compactFailed = reasonOf(err); fault('press: command', err); return writeTick($) })
            .catch(err => fault('press: compact reread', err))
          await writeTick($)   // the chip looks sent
        }
      }
      else if (press === 'usage' || press === 'context') void $.command.run({ command: press }).catch(err => fault('press: command', err))
    } catch (err) { fault('press', err) }
    return {}
  })
}

export const view = async ($: EngineInterface, bodyColumns: number): Promise<PanelView> => {
  const u = await read($, ui)
  await read($, tick); await read($, stats)   // read only to subscribe the drawing to the repaints
  let code: Stats['code'] = null
  try { code = codeOf(await read($, { plugin: 'ponytail', key: 'band' } as const)) } catch (err) { fault('ponytail band', err) }
  const now = await $.clock.now(), s = statsOf(now, code)
  if (s.context) settles.context = settle(settles.context, s.context.pct, now)
  for (const l of s.limits) { const k = l.kind === 'five_hour' ? '5h' : '7d'; settles[k] = settle(settles[k], l.pct, now) }
  return { stats: s, crew: EMPTY_CREW, ui: u, loops: STILL, busy: turn.turn !== null, armed: false, bodyColumns, now,
    settles: animations ? moving(settles, now) : {}, still: !animations, alone: true, ...(caught.summary() ? { faults: caught.summary()! } : {}),
    ...compactState(compactSent, compactFailed, compacted) }
}
