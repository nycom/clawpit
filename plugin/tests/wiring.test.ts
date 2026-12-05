import { test, expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { fresh, memory, register, reset } from '../hooks/register'

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]
type Write = { plugin: string; key: string; value: unknown }

const T0 = Date.UTC(2026, 10, 21, 12, 0, 0)
const USAGE = { startedAt: T0, context: { window: 200_000 }, rateLimits: [], cost: { usd: 1 } }

// The engine beneath clawpit: a frozen clock, a store in memory whose writes are counted, the answers
// each event needs, and a record of every atom write.
const setup = (on: OnT, o: { store?: Record<string, unknown>; usage?: () => unknown; surfaces?: () => string[]; idThrows?: boolean } = {}) => {
  const clock = mock.clock(on, { now: T0 })
  const store = new Map<string, unknown>(Object.entries(o.store ?? {}))
  const storeSets: string[] = []
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => { storeSets.push(e.key); store.set(e.key, e.value); return { value: undefined } })
  on('store.delete', (_$, e) => { store.delete(e.key); return { value: undefined } })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => { if (o.idThrows) throw new Error('no session'); return { value: 's1' } })
  const prompts = { n: 3 }   // the engine's count of the session's prompts, as $.session.turns() gives it
  on('session.turns', () => ({ value: prompts.n }))
  on('session.usage', async () => ({ value: (await (o.usage ?? (() => USAGE))()) as never }))
  if (o.surfaces) { const surfaces = o.surfaces; on('session.surfaces', () => ({ value: surfaces() as never })) }
  on('session.measure', (_$, e) => ({ changed: e.changed ?? [] }))
  on('session.attach', (_$, e) => ({ clientId: e.clientId }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  let agent = 0
  const writes: Write[] = []
  // Beneath clawpit, where savvy's auto-open reads takeover on agent.spawn: the spawn joins the write log, so a test sees what came first.
  on('agent.spawn', () => { writes.push({ plugin: 'engine', key: 'spawn', value: null }); return { model: 'claude-opus-5-5', agentId: `w${++agent}` } })
  on('state.set', (_$, e, next) => { writes.push({ plugin: e.plugin, key: e.key, value: e.value }); return next(e) })
  const mine = (key?: string) => writes.filter(w => w.plugin === 'clawpit' && (key === undefined || w.key === key))
  const last = (key: string) => mine(key).at(-1)?.value
    // Whether clawpit's takeover read true when each spawn reached beneath clawpit.
  const takenAtSpawn = () => writes.flatMap((w, i) => w.key === 'spawn' ? [writes.slice(0, i).some(x => x.plugin === 'clawpit' && x.key === 'takeover' && x.value === true)] : [])
  return { clock, store, storeSets, writes, mine, last, takenAtSpawn, prompts }
}

const start = ($: $T, surface: 'desktop' | 'terminal' = 'desktop') => $.session.start({ cwd: '/', surface, isInteractive: true })
const spawn = ($: $T, description: string, parentAgentId?: string, resume?: string) =>
  $.agent.spawn({ tool_use_id: description, prompt: '', description, subagentType: 'implementer', provider: 'claude', parentModel: 'x', background: false, fork: false,
    ...(parentAgentId ? { parentAgentId } : {}), ...(resume ? { resume: { agentId: resume } } : {}) } as never)
const done = ($: $T, agentId: string | undefined, reason = 'answer', durationMs = 120_000) =>
  $.turn.complete({ reason, answer: '', durationMs, isAborted: reason === 'aborted', turnId: agentId ?? 'm', ...(agentId ? { agentId } : {}),
    usage: { model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 1 } } as never)

test('wiring: a throwing tracker leaves the tool result untouched', async ($, on) => {
  setup(on)
  const beneath = { result: { structuredPatch: 7, type: 'update', gitDiff: null } }
  on('tool.call', () => beneath as never)
  await start($)
  const out = await $.tool.call({ tool: 'Edit', file_path: 7 as never, old_string: '', new_string: '' } as never)
  expect(out.result).toEqual(beneath.result)
  expect(out.deny).toBeUndefined()
})

test('wiring: N tool calls write no atom', async ($, on) => {
  const w = setup(on)
  on('tool.call', () => ({ result: { type: 'text', file: { filePath: '/a.ts', content: '', numLines: 0, startLine: 1, totalLines: 0 } } }) as never)
  await start($)
  await spawn($, 'fix the cache')
  const before = w.mine().length
  for (let i = 0; i < 20; i++) await $.tool.call({ tool: 'Read', file_path: `/src/f${i}.ts`, agentId: 'w1' } as never)
  expect(w.mine().length).toBe(before)
})

test('wiring: turn.start then turn.complete fills the session figures and idleSince', async ($, on) => {
  let usd = 1
  const w = setup(on, { usage: () => ({ ...USAGE, cost: { usd } }) })
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect(w.last('idleSince')).toBeNull()
  usd = 1.25
  await w.clock.advance(90_000)
  await done($, undefined)
  expect(w.last('idleSince')).toBe(T0 + 90_000)
  const s = w.last('stats') as { turn: unknown; session: { turns: number; tokens: number; agentMs: number; lastTurnUsd: number; costUsd: number } }
  expect(s.turn).toBeNull()
  expect(s.session).toEqual({ costUsd: 1.25, lastTurnUsd: 0.25, turns: 1, tokens: 121, agentMs: 120_000, turnCosts: [0.25] })
})

// Two hooks in flight at once: a main tool call waits on its usage reading while the turn starts.
test('wiring: a tool call waiting on usage does not undo a turn that starts meanwhile', async ($, on) => {
  let usd = 1, hold = false, release = () => {}, reached = () => {}
  const atUsage = new Promise<void>(r => { reached = r })
  const w = setup(on, { usage: async () => {
    if (hold) { hold = false; reached(); await new Promise<void>(r => { release = r }) }
    return { ...USAGE, cost: { usd } }
  } })
  on('tool.call', () => ({ result: {} }) as never)
  await start($)
  hold = true
  const call = $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
  await atUsage
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  release()
  await call
  usd = 1.25
  await done($, undefined)
  expect((w.last('stats') as { session: { lastTurnUsd: number | null } }).session.lastTurnUsd).toBe(0.25)
})

test('wiring: an answered agent turn records its duration once, a second run of the same agent does not', async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'implement the fold')
  await done($, 'w1', 'answer', 300_000)
  await done($, 'w1', 'answer', 60_000)
  const key = 'eta:implementer · claude-opus-5-5 · implement'
  expect(w.store.get(key)).toEqual([300_000])
  expect(w.store.get('eta:implementer · claude-opus-5-5')).toEqual([300_000])
  expect(w.store.get('eta:implementer')).toEqual([300_000])
})

// savvy-progress publishing its stage list: entries are "word=phase", a bare word is accepted.
const stagesWords = {
  name: 'savvy-progress',
  register(on: OnT) { on('session.start', async ($, e, next) => { await $.state.set({ plugin: 'savvy-progress', key: 'stages' } as never, ['build=delegate', 'ship'] as never); return next(e) }) },
}
const stagesOdd = {
  name: 'savvy-progress',
  register(on: OnT) { on('session.start', async ($, e, next) => { await $.state.set({ plugin: 'savvy-progress', key: 'stages' } as never, ['c++=review', 'fix'] as never); return next(e) }) },
}
const stagesJunk = {
  name: 'savvy-progress',
  register(on: OnT) { on('session.start', async ($, e, next) => { await $.state.set({ plugin: 'savvy-progress', key: 'stages' } as never, [1, 2] as never); return next(e) }) },
}

test('wiring: the ETA keys use the stage words savvy publishes', { plugins: [stagesWords] }, async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'build the fold')
  await done($, 'w1', 'answer', 300_000)
  expect(w.store.get('eta:implementer · claude-opus-5-5 · build')).toEqual([300_000])
})

test('wiring: a stages value that is not a list of words keeps today\'s keys', { plugins: [stagesJunk] }, async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'implement the fold')
  await done($, 'w1', 'answer', 300_000)
  expect(w.store.get('eta:implementer · claude-opus-5-5 · implement')).toEqual([300_000])
})

test('wiring: a published word with regex characters does not stop the ETA record', { plugins: [stagesOdd] }, async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'schema fix c1')
  await done($, 'w1', 'answer', 300_000)
  expect(w.store.get('eta:implementer · claude-opus-5-5 · fix')).toEqual([300_000])
})

test('wiring: a failed or aborted agent turn records nothing', async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'implement a')
  await spawn($, 'implement b')
  await spawn($, 'implement c', undefined, 'w0')
  await done($, 'w1', 'error')
  await done($, 'w2', 'aborted')
  await done($, 'w3', 'answer')
  expect(w.storeSets.filter(k => k.startsWith('eta:'))).toEqual([])
})

test('wiring: a stored size is restored at session.start; a bad stored size is full', async ($, on) => {
  const w = setup(on, { store: { size: 'line' } })
  await start($)
  expect(w.last('ui')).toEqual({ size: 'line', open: null, shut: ['ended'], paneOpen: false })
  w.store.set('size', 'huge')
  await start($)
  expect((w.last('ui') as { size: string }).size).toBe('full')
})

test('wiring: the stored durations are loaded at session.start and a new one appends to them', async ($, on) => {
  const w = setup(on, { store: { 'eta:implementer': [1, 2], 'eta:junk': 'x', other: [9] } })
  await start($)
  await spawn($, 'implement the fold')
  await done($, 'w1', 'answer', 300_000)
  expect(w.store.get('eta:implementer')).toEqual([1, 2, 300_000])
  expect(w.store.get('other')).toEqual([9])
})

test('wiring: a failed readings write still starts the tick', async ($, on) => {
  const w = setup(on, { idThrows: true })
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const at = w.mine('tick').length
  await w.clock.advance(3_000)
  expect(w.mine('tick').length - at).toBe(3)
})

test('wiring: the tick runs at 1 Hz while busy and stops when idle with nothing time-based on screen', async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const at = w.mine('tick').length
  await w.clock.advance(3_000)
  expect(w.mine('tick').length - at).toBe(3)
  await done($, undefined)
  const idle = w.mine('tick').length
  await w.clock.advance(60_000)
  expect(w.mine('tick').length).toBe(idle)
})

// savvy-progress as clawpit sees it: a run per spawn in its agents atom, ended by the agent's turn.complete.
const savvy = {
  name: 'savvy-progress',
  register(on: OnT) {
    const ref = { plugin: 'savvy-progress', key: 'agents' } as const
    on('agent.spawn', async ($, e, next) => {
      const out = await next(e)
      const list = ((await $.state.get(ref)).value ?? []) as unknown[]
      const run = { id: out.agentId, agentId: out.agentId, type: e.subagentType, description: e.description, model: out.model, status: 'running', startedAt: 0, contextTokens: 0, contextMax: 1, costUsd: 0 }
      await $.state.set(ref, [...list, run] as never)
      return out
    })
    on('turn.complete', async ($, e, next) => {
      const out = await next(e)
      const list = ((await $.state.get(ref)).value ?? []) as { agentId?: string }[]
      await $.state.set(ref, list.map(r => (r.agentId === e.agentId ? { ...r, status: 'done', endedAt: 1 } : r)) as never)
      return out
    })
  },
}

test('wiring: a running agent keeps the tick at 1 Hz with no main turn', { plugins: [savvy] }, async ($, on) => {
  const w = setup(on)
  await start($)
  await spawn($, 'fix it')
  let at = w.mine('tick').length
  await w.clock.advance(2_000)
  expect(w.mine('tick').length - at).toBe(2)
  await done($, 'w1')
  at = w.mine('tick').length
  await w.clock.advance(5_000)
  expect(w.mine('tick').length).toBe(at)
})

test('wiring: with no stages atom the drawing and the ETA record use today\'s stage words', { plugins: [savvy] }, async ($, on) => {
  const key = 'eta:implementer · claude-opus-5-5 · implement', w = setup(on, { store: { [key]: [300_000, 300_000, 300_000] } })
  on('ui.render', (h, e) => h.ui.resolve(e).Box({ key: 'beneath', children: [] }))
  await start($)
  await spawn($, 'implement the fold')
  const ui = await $.ui.mount({ plugin: 'clawpit', surface: 'desktop', component: 'Pane', requestId: 'clawpit-agents',
    props: { title: 'Agents', isFocused: false, bodyColumns: 52, placement: 'dock' } as never })
  const alts = ((await ui.findAll({})) as unknown as { type: string; props: Record<string, unknown> }[])
    .flatMap(n => (n.type === 'Svg' ? [String(n.props.alt)] : n.type === 'Client' ? [String((n.props.props as { alt?: unknown } | undefined)?.alt)] : []))
  // "slower" is the ETA of the implement stage's history: the stage word matched with savvy silent.
  expect(alts).toEqual(['Subagents: 1 running · 0 done · ≈$0.00', 'Running 1', 'implement crab', 'implement the fold, Opus 5.5, slower'])
  await ui.unmount()
  await done($, 'w1', 'answer', 120_000)
  expect(w.store.get(key)).toEqual([300_000, 300_000, 300_000, 120_000])
})

test('wiring: ten minutes after the turn ends one tick fires', async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  const at = w.mine('tick').length
  await w.clock.advance(599_999)
  expect(w.mine('tick').length).toBe(at)
  await w.clock.advance(1)
  expect(w.mine('tick').length).toBe(at + 1)
  await w.clock.advance(1_200_000)
  expect(w.mine('tick').length).toBe(at + 1)
})

test('wiring: a new turn cancels the ten-minute wake', async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  await w.clock.advance(300_000)
  await $.turn.start({ text: 'again', turnId: 'm2' } as never)
  await done($, undefined)
  const at = w.mine('tick').length
  await w.clock.advance(300_000)
  expect(w.mine('tick').length).toBe(at)
  await w.clock.advance(300_000)
  expect(w.mine('tick').length).toBe(at + 1)
})

test('wiring: on the terminal surface takeover stays false', async ($, on) => {
  const w = setup(on)
  await start($, 'terminal')
  expect(w.mine('takeover')).toEqual([])
})

test('wiring: on the desktop surface takeover is true', async ($, on) => {
  const w = setup(on)
  await start($)
  expect(w.last('takeover')).toBe(true)
})

test('wiring: the start-up work runs once', async ($, on) => {
  let usage = 0
  const w = setup(on, { usage: () => (usage += 1, USAGE), surfaces: () => ['desktop'] })
  await Promise.all([spawn($, 'fix the cache'), spawn($, 'fix the tests')])
  expect(usage).toBe(1)
  expect(w.last('takeover')).toBe(true)
})

test('wiring: after a reload, the first observer call on a desktop session sets takeover', async ($, on) => {
  const w = setup(on, { surfaces: () => ['desktop'] })
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect(w.last('takeover')).toBe(true)
})

test('wiring: a terminal-only session never sets takeover', async ($, on) => {
  const w = setup(on, { surfaces: () => ['terminal'] })
  on('tool.call', () => ({ result: {} }) as never)
  await start($, 'terminal')
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
  await done($, undefined)
  expect(w.mine('takeover')).toEqual([])
})

test('wiring: a desktop surface attaching sets takeover', async ($, on) => {
  let roster = ['terminal']
  const w = setup(on, { surfaces: () => roster })
  await start($, 'terminal')
  expect(w.mine('takeover')).toEqual([])
  roster = ['terminal', 'desktop']
  const out = await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(out).toEqual({ clientId: 'desktop:default' })
  expect(w.last('takeover')).toBe(true)
})

test('wiring: a session started headless, as one session starts another, takes over before its first agent', async ($, on) => {
  let roster: string[] = []
  const w = setup(on, { surfaces: () => roster })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await spawn($, 'design the pane')
  expect(w.takenAtSpawn()).toEqual([true])
  roster = ['desktop']
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(w.last('takeover')).toBe(true)
  expect(w.mine('takeover')).toHaveLength(1)
})

test('wiring: after a reload in a headless session, the first agent.spawn takes over before savvy reads it', async ($, on) => {
  const w = setup(on, { surfaces: () => [] })
  await spawn($, 'design the pane')
  expect(w.takenAtSpawn()).toEqual([true])
})

test('wiring: after a reload in a headless session, the first tool call takes over before the tool runs beneath', async ($, on) => {
  const w = setup(on, { surfaces: () => [] })
  on('tool.call', () => { w.writes.push({ plugin: 'engine', key: 'tool', value: null }); return { result: {} } as never })
  await $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
  const at = (key: string) => w.writes.findIndex(x => x.key === key)
  expect(at('takeover')).toBeGreaterThan(-1)
  expect(at('takeover')).toBeLessThan(at('tool'))
})

for (const surface of ['vscode', 'mobile'] as const)
  test(`wiring: a session on ${surface} with no desktop never takes over; a desktop attaching does`, async ($, on) => {
    let roster: string[] = [surface]
    const w = setup(on, { surfaces: () => roster })
    on('tool.call', () => ({ result: {} }) as never)
    await $.session.start({ cwd: '/', surface, isInteractive: true } as never)
    await $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
    await spawn($, 'design the pane')
    expect(w.mine('takeover')).toEqual([])
    roster = [surface, 'desktop']
    await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
    expect(w.last('takeover')).toBe(true)
  })

// savvy-progress's session need, set through a test-only tool; an older savvy never writes the atom.
const needer = {
  name: 'savvy-progress',
  register(on: OnT) {
    on('tool.call', { tool: 'savvy-need' }, async ($, e) => {
      await $.state.set({ plugin: 'savvy-progress', key: 'need' }, (e as unknown as { need: never }).need)
      return { result: {} } as never
    })
  },
}
test('wiring: with no need atom the pane draws today\'s empty state; a session need draws its row and ticks once a minute while it shows', { plugins: [needer] }, async ($, on) => {
  const w = setup(on)
  on('ui.render', (h, e) => h.ui.resolve(e).Box({ key: 'beneath', children: [] }))
  await start($)
  const ui = await $.ui.mount({ plugin: 'clawpit', surface: 'desktop', component: 'Pane', requestId: 'clawpit-agents',
    props: { title: 'Agents', isFocused: false, bodyColumns: 52, placement: 'dock' } as never })
  const alts = async () => ((await ui.findAll({})) as unknown as { type: string; props: Record<string, unknown> }[])
    .flatMap(n => (n.type === 'Svg' ? [String(n.props.alt)] : n.type === 'Client' ? [String((n.props.props as { alt?: unknown } | undefined)?.alt)] : []))
  expect(await alts()).toEqual(['No agents yet. Agents you start show up here'])
  let at = w.mine('tick').length
  await w.clock.advance(60_000)
  expect(w.mine('tick').length).toBe(at)
  await $.tool.call({ tool: 'savvy-need', need: { text: 'Which branch?', since: T0 + 60_000 } } as never)
  expect(await alts()).toContain('Claude needs you, waiting <1m: Which branch?. Answer in the prompt.')
  at = w.mine('tick').length
  await w.clock.advance(60_000)
  expect(w.mine('tick').length).toBe(at + 1)
  expect(await alts()).toContain('Claude needs you, waiting 1m: Which branch?. Answer in the prompt.')
  await $.tool.call({ tool: 'savvy-need', need: null } as never)
  expect(await alts()).toEqual(['No agents yet. Agents you start show up here'])
  at = w.mine('tick').length
  await w.clock.advance(120_000)
  expect(w.mine('tick').length).toBe(at)
  await ui.unmount()
})

test('wiring: the minute tick follows savvy\'s need atom from its own observer, with nothing drawn', { plugins: [needer] }, async ($, on) => {
  const w = setup(on)
  await start($)
  let at = w.mine('tick').length
  await $.tool.call({ tool: 'savvy-need', need: { text: 'Which branch?', since: T0 } } as never)
  await w.clock.advance(60_000)
  expect(w.mine('tick').length).toBe(at + 1)
  await $.tool.call({ tool: 'savvy-need', need: null } as never)
  at = w.mine('tick').length
  await w.clock.advance(120_000)
  expect(w.mine('tick').length).toBe(at)
})

// /clawpit-setup beneath a mocked /config list, engine dialog and config writes.
type Row = { key: string; label: string; description: string; kind: string; value: unknown; options?: string[] }
const row = (r: Row) => ({ ...r, provider: { plugin: r.key.split('.')[0], tier: 'user' }, isLocked: false })
const ROWS = [
  row({ key: 'savvy-progress.sessionNeed', label: 'Session needs', description: 'Light Needs you?', kind: 'choice', value: 'unasked', options: ['unasked', 'off', 'both', 'ask', 'tool'] }),
  row({ key: 'savvy-progress.stages', label: 'Stages', description: 'Words', kind: 'text', value: ['a=b'] }),
  row({ key: 'clawpit.animations', label: 'Animations', description: 'Walk the crabs?', kind: 'boolean', value: true }),
  row({ key: 'savvy-progress.showCost', label: 'Show cost', description: 'Show the cost?', kind: 'boolean', value: true }),
]
// `said` answers each dialog in turn; a thrown one is a dismissed dialog.
const config = (on: OnT, said: (string | Error)[], rows: unknown[] | (() => unknown[]) = ROWS, onSet?: (key: string) => unknown) => {
  const asked: { question: string; options: string[]; header: string }[] = [], sets: { key: string; value: unknown }[] = []
  let n = 0
  on('config.list', () => ({ value: typeof rows === 'function' ? rows() : rows }) as never)
  // The rest of boot answered, so a test sees only the errors it causes.
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.call', { tool: 'AskUserQuestion' } as never, ((_$: unknown, e: { questions: { question: string; header: string; options: { label: string }[] }[] }) => {
    const q = e.questions[0]
    asked.push({ question: q.question, header: q.header, options: q.options.map(o => o.label) })
    const a = said[n++]
    if (a instanceof Error) throw a
    return { result: { answers: { [q.question]: a } } }
  }) as never)
  // A string from onSet refuses the write with that reason.
  on('config.set', (_$, e) => { sets.push({ key: e.key, value: e.value }); const deny = onSet?.(e.key); return typeof deny === 'string' ? { deny } : { value: e.value } })
  return { asked, sets }
}
const registered = (on: OnT) => { const names: { name: string; description: string }[] = []; on('command.register', (_$, e) => { names.push({ name: e.name, description: e.description }); return { value: { command: e.name } } }); return names }
const setupRun = ($: $T) => $.command.run({ command: 'clawpit-setup', args: '' })

test('setup command: registered at boot with its one-line description', async ($, on) => {
  setup(on)
  const names = registered(on)
  await start($)
  expect(names).toContainEqual({ name: 'clawpit-setup', description: 'Set up clawpit and savvy-progress' })
})

test('setup command: one dialog per boolean or choice row, answers written at the end, savvy keys first', async ($, on) => {
  const w = setup(on)
  const c = config(on, ['both', 'Off', 'On (current)'])
  await start($)
  const out = await setupRun($)
  expect(c.asked.map(a => [a.header, a.question, a.options])).toEqual([
    ['Session need', 'Light Needs you?', ['off (current)', 'both', 'ask', 'tool']],
    ['Animations', 'Walk the crabs?', ['On (current)', 'Off']],
    ['Show cost', 'Show the cost?', ['On (current)', 'Off']],
  ])
  expect(c.sets).toEqual([{ key: 'savvy-progress.sessionNeed', value: 'both' }, { key: 'clawpit.animations', value: false }])
  expect(out.text).toBe('Saved 2 settings. 1 other setting is edited in /config.')
  expect(w.store.has('setupPending')).toBe(false)
})

test('setup command: the answers still to write are stored before each own-key write', async ($, on) => {
  const w = setup(on)
  const rows = [row({ key: 'clawpit.animations', label: 'Animations', description: 'Walk?', kind: 'boolean', value: true }),
    row({ key: 'clawpit.other', label: 'Other', description: 'Other?', kind: 'boolean', value: false })]
  const seen: unknown[] = []
  const c = config(on, ['Off', 'On'], rows, key => seen.push([key, w.store.get('setupPending')]))
  await start($)
  const out = await setupRun($)
  expect(out.text).toBe('Saved 2 settings.')
  expect(c.sets.map(s => s.key)).toEqual(['clawpit.animations', 'clawpit.other'])
  expect(seen).toEqual([['clawpit.animations', [{ key: 'clawpit.other', value: true }]], ['clawpit.other', []]])
})

test('setup command: a dismissed dialog ends the walk and the earlier answers are still written', async ($, on) => {
  setup(on)
  const c = config(on, ['ask', new Error('dismissed')])
  await start($)
  const out = await setupRun($)
  expect(c.asked).toHaveLength(2)
  expect(c.sets).toEqual([{ key: 'savvy-progress.sessionNeed', value: 'ask' }])
  expect(out.text).toBe('Saved 1 setting. 1 other setting is edited in /config.')
})

test('setup command: Other text is ignored unless it equals an option; an unchanged answer is not written', async ($, on) => {
  setup(on)
  const c = config(on, ['whatever', 'On (current)', 'Off'])
  await start($)
  const out = await setupRun($)
  expect(c.sets).toEqual([{ key: 'savvy-progress.showCost', value: false }])
  expect(out.text).toContain('Saved 1 setting.')
})

test('setup command: a config list failure shows the real error, asks nothing, and is counted', async ($, on) => {
  setup(on)
  let fail = false
  // A throwing answer is skipped, so the engine rejects the call with an Error, as a failing list would.
  const c = config(on, [], () => { if (fail) throw new Error('busy'); return ROWS })
  await start($)
  fail = true
  expect((await setupRun($)).text).toBe('Setup could not read the settings: no implementation for config.list. Use /config.')
  expect(c.asked).toHaveLength(0)
  fail = false
  expect((await setupRun($)).text).toBe('Saved 0 settings. 1 other setting is edited in /config. '
    + '1 error caught since clawpit loaded, first in setup: config list: no implementation for config.list.')
})

test('setup command: a refused write is named with its reason and not counted as saved', async ($, on) => {
  setup(on)
  const c = config(on, ['both', 'Off', 'Off'], ROWS, key => key === 'savvy-progress.showCost' ? 'a managed setting owns it' : undefined)
  await start($)
  const out = await setupRun($)
  expect(c.sets.map(s => s.key)).toEqual(['savvy-progress.sessionNeed', 'savvy-progress.showCost', 'clawpit.animations'])
  expect(out.text).toMatch(/^Saved 2 settings\. Not saved: savvy-progress\.showCost \(a managed setting owns it\)\.( |$)/)
})

test('setup command: a write that throws is named and counted as a caught error', async ($, on) => {
  setup(on)
  config(on, ['both', 'On (current)', 'On (current)'], ROWS, () => { throw new Error('disk full') })
  await start($)
  expect((await setupRun($)).text).toBe('Saved 0 settings. Not saved: savvy-progress.sessionNeed (no implementation for config.set). 1 other setting is edited in /config. '
    + '1 error caught since clawpit loaded, first in setup: savvy write: no implementation for config.set.')
})

test('setup command: the hooks\' caught errors are counted in the answer, and none says nothing', async ($, on) => {
  let broken = false
  setup(on, { usage: () => { if (broken) throw new Error('down'); return USAGE } })
  config(on, ['ask'])
  await start($)
  expect((await setupRun($)).text).toBe('Saved 1 setting. 1 other setting is edited in /config.')
  broken = true
  await $.session.measure({ changed: ['context'] } as never)
  expect((await setupRun($)).text).toMatch(/^Saved 0 settings\. 1 other setting is edited in \/config\. \d+ errors? caught since clawpit loaded, first in session\.measure: no implementation for session\.usage\.$/)
})

test('setup command: pending answers are applied at the next boot, once, and only where the row differs', async ($, on) => {
  const w = setup(on, { store: { setupPending: [{ key: 'clawpit.animations', value: false }, { key: 'clawpit.other', value: true }] } })
  const rows = [row({ key: 'clawpit.animations', label: 'Animations', description: 'Walk?', kind: 'boolean', value: true }),
    row({ key: 'clawpit.other', label: 'Other', description: 'Other?', kind: 'boolean', value: true })]
  const c = config(on, [], rows)
  await start($)
  await w.clock.advance(1)   // the apply runs beside boot, not inside it
  expect(c.sets).toEqual([{ key: 'clawpit.animations', value: false }])
  expect(w.store.has('setupPending')).toBe(false)
})

test('wiring: a measure that names only figures the panel does not draw reads nothing; no list reads all', async ($, on) => {
  let reads = 0
  const w = setup(on, { usage: () => { reads += 1; return USAGE } })
  await start($)
  const before = { reads, stats: w.mine('stats').length }
  await $.session.measure({ changed: ['promptCache'] } as never)
  expect({ reads, stats: w.mine('stats').length }).toEqual(before)
  for (const changed of [['context'], ['rateLimits'], ['cost', 'promptCache']]) {
    const n = reads
    await $.session.measure({ changed } as never)
    expect(reads).toBe(n + 1)
  }
  // An engine that sends no list: everything is read.
  const n = reads
  await $.session.measure({} as never)
  expect(reads).toBe(n + 1)
})

// D35: the per-turn readings live in clawpit's own readings atom, so a plugin reload keeps them; a reset clears them.
type R = { v: number; turn: { session: { turns: number; tokens: number } }; tests: unknown; ctxHistory: number[]; logs: Record<string, unknown[]> }
const LOG = { kind: 'step', text: 'step 2 of 4', at: T0 - 1000 }
const KEPT = { v: 1, session: 's1', turns: 3, turn: { turn: null, cost0: 1, idleSince: T0 - 5000, session: { costUsd: 1, lastTurnUsd: 0.5, turns: 3, tokens: 900, agentMs: 60_000, turnCosts: [0.25, 0.25, 0.5] } },
  tests: { passed: 12, failed: 1, at: T0 - 2000 }, ctxHistory: [1000, 2000, 3000], logs: { w1: [LOG] } }
// What a reload leaves: the engine still holds the readings atom (and savvy's agents) as the last load wrote them. Read
// through state.get until clawpit writes its own readings again.
const keep = (on: OnT, w: ReturnType<typeof setup>, kept: unknown = KEPT, runs?: unknown[]) => {
  on('state.get', (_$, e, next) => {
    const written = w.mine('readings').length > 0
    const k = e as { plugin?: string; key?: string }
    if (k.plugin === 'clawpit' && k.key === 'readings' && !written) return { value: { value: kept, version: 1 } } as never
    if (k.plugin === 'savvy-progress' && k.key === 'agents' && runs) return { value: { value: runs, version: 1 } } as never
    return next(e)
  })
}
// costUsd: the session's own usage, read again at boot.
const FRESH = { v: 1, session: 's1', turns: 3, turn: { turn: null, cost0: null, idleSince: null, session: { costUsd: 1, lastTurnUsd: null, turns: 0, tokens: 0, agentMs: 0 } }, tests: null, ctxHistory: [], logs: {} }

test('wiring: each main turn writes the readings beside the stats', async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  const r = w.last('readings') as R
  expect(r.v).toBe(1)
  expect(r.turn.session).toMatchObject({ turns: 1, tokens: 121 })
})

test('wiring: after a reload the first observer takes the readings back, and the next turn counts on from them', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const s = w.last('stats') as { tests: unknown; session: { turns: number } }
  expect(s.tests).toEqual(KEPT.tests)
  expect(s.session.turns).toBe(3)
  await done($, undefined)
  expect((w.last('stats') as { session: { turns: number; tokens: number } }).session).toMatchObject({ turns: 4, tokens: 1021 })
  const r = w.last('readings') as R
  expect(r.ctxHistory).toEqual(KEPT.ctxHistory)
  expect(r.tests).toEqual(KEPT.tests)
})

test('wiring: kept step logs come back for the runs savvy still lists', async ($, on) => {
  const w = setup(on)
  keep(on, w, KEPT, [{ id: 'w1', type: 'implementer', description: 'fix the cache', model: 'claude-opus-5-5', status: 'running',
    startedAt: T0 - 9000, contextTokens: 0, contextMax: 200_000, costUsd: 0 }])
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('readings') as R).logs).toEqual({ w1: [LOG] })
})

for (const source of ['clear', 'resume'] as const)
  test(`wiring: a /${source} after a reload clears the kept readings`, async ($, on) => {
    const w = setup(on)
    on('classic.SessionStart', () => ({}) as never)
    keep(on, w)
    await $.classic.SessionStart({ source } as never)
    expect(w.last('readings')).toEqual(FRESH)
    expect((w.last('stats') as { tests: unknown; session: { turns: number } }).session.turns).toBe(0)
  })

test('wiring: a new session clears the kept readings', async ($, on) => {
  const w = setup(on)
  keep(on, w, { ...KEPT, session: 's0' })   // the last conversation's: a new one has its own id
  await start($)
  expect(w.last('readings')).toEqual(FRESH)
})

// A reload delivers session.start to the new load too, with the same session id and no prompt row of its own.
test('wiring: the session.start a reload delivers takes the readings back', async ($, on) => {
  const w = setup(on)
  keep(on, w, KEPT, [{ id: 'w1', type: 'implementer', description: 'fix the cache', model: 'claude-opus-5-5', status: 'running',
    startedAt: T0 - 9000, contextTokens: 0, contextMax: 200_000, costUsd: 0 }])
  await start($)
  const s = w.last('stats') as { tests: unknown; session: { turns: number } }
  expect([s.session.turns, s.tests]).toEqual([3, KEPT.tests])
  expect((w.last('readings') as R).logs).toEqual({ w1: [LOG] })
})

test('wiring: a later session.start in the same load still clears the readings', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  await start($)
  await start($)
  expect(w.last('readings')).toEqual(FRESH)
})

test('wiring: a reload\'s session.start after a prompt clawpit did not see drops the kept readings', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  w.prompts.n = 4
  await start($)
  expect(w.last('readings')).toMatchObject({ turns: 4, turn: { session: { turns: 0 } }, tests: null })
})

test('wiring: kept readings of another shape are not taken', async ($, on) => {
  const w = setup(on)
  keep(on, w, { ...KEPT, v: 2 })
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('stats') as { tests: unknown; session: { turns: number } }).session.turns).toBe(0)
})

test('wiring: a /clear that lands while a reload reads the kept readings does not bring them back', async ($, on) => {
  const w = setup(on)
  on('classic.SessionStart', () => ({}) as never)
  let release!: () => void, asked!: () => void
  const gate = new Promise<void>(r => { release = r }), reached = new Promise<void>(r => { asked = r })
  let first = true
  on('state.get', async (_$, e, next) => {
    const k = e as { plugin?: string; key?: string }
    if (k.plugin === 'clawpit' && k.key === 'readings' && first) { first = false; asked(); await gate; return { value: { value: KEPT, version: 1 } } as never }
    return next(e)
  })
  const boot = $.session.measure({} as never)   // the first observer of the new load: its boot waits on the readings read
  await reached
  await $.classic.SessionStart({ source: 'clear' } as never)   // the reset lands in full while the reload's read still waits
  release()
  await boot
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const s = w.last('stats') as { tests: unknown; session: { turns: number } }
  expect([s.session.turns, s.tests]).toEqual([0, null])
  expect((w.last('readings') as R).turn.session.turns).toBe(0)
})

test('wiring: a reset clears the kept readings at once, before anything else is read', async ($, on) => {
  const w = setup(on)
  on('classic.SessionStart', () => ({}) as never)
  keep(on, w)
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(w.mine('readings')[0]?.value).toBeNull()
})

test('wiring: kept readings from another session are not taken back', async ($, on) => {
  const w = setup(on)
  keep(on, w, { ...KEPT, session: 's0' })
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('stats') as { session: { turns: number } }).session.turns).toBe(0)
  expect((w.last('stats') as { tests: unknown }).tests).toBeNull()
})

test('wiring: kept readings are not taken back when the session had prompts since they were written', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  w.prompts.n = 5   // two prompts went by while clawpit was off
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('stats') as { session: { turns: number } }).session.turns).toBe(0)
  expect((w.last('stats') as { tests: unknown }).tests).toBeNull()
})

test('wiring: kept readings with no slash command after them are not taken back at one prompt more', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  w.prompts.n = 4
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('stats') as { session: { turns: number } }).session.turns).toBe(0)
})

// /reload-plugins is itself a slash command: where the engine keeps its row as a user row, $.session.turns() counts it, so
// a reload reads one more than the last write. Its submit, seen before the reload runs, marks the readings to allow that row.
const RELOAD = { text: '/reload-plugins', command: { name: 'reload-plugins', args: '' }, origin: { kind: 'composer' }, wait: false }

test('wiring: a /reload-plugins submit marks the readings at the count before its own row, until the count moves on', async ($, on) => {
  const w = setup(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  expect((w.last('readings') as { command?: true }).command).toBeUndefined()
  await $.prompt.submit(RELOAD as never)
  expect(w.last('readings')).toMatchObject({ turns: 3, command: true, turn: { session: { turns: 1 } } })
  await $.session.measure({ changed: ['context'] } as never)
  expect((w.last('readings') as { command?: true }).command).toBe(true)   // its row not counted yet: the mark stays
  w.prompts.n = 4
  await $.session.measure({ changed: ['context'] } as never)
  expect(w.last('readings')).toMatchObject({ turns: 4 })
  expect((w.last('readings') as { command?: true }).command).toBeUndefined()
})

test('wiring: another slash command submit leaves the readings unmarked', async ($, on) => {
  const w = setup(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  await $.prompt.submit({ ...RELOAD, text: '/plugin', command: { name: 'plugin', args: '' } } as never)
  await $.session.measure({ changed: ['context'] } as never)
  expect((w.last('readings') as { command?: true }).command).toBeUndefined()
})

test('wiring: a reload whose own command row the engine counts takes the turn, the tests and the step logs back', async ($, on) => {
  const w = setup(on)
  keep(on, w, { ...KEPT, command: true }, [{ id: 'w1', type: 'implementer', description: 'fix the cache', model: 'claude-opus-5-5', status: 'running',
    startedAt: T0 - 9000, contextTokens: 0, contextMax: 200_000, costUsd: 0 }])
  w.prompts.n = 4   // the /reload-plugins row
  await $.session.measure({ changed: ['context'] } as never)
  const s = w.last('stats') as { tests: unknown; session: { turns: number } }
  expect([s.session.turns, s.tests]).toEqual([3, KEPT.tests])
  expect((w.last('readings') as R).logs).toEqual({ w1: [LOG] })
})

test('wiring: a prompt beside the reload command row still drops the kept readings', async ($, on) => {
  const w = setup(on)
  keep(on, w, { ...KEPT, command: true })
  w.prompts.n = 5   // the command row and a prompt clawpit never saw
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect((w.last('stats') as { session: { turns: number } }).session.turns).toBe(0)
  expect((w.last('stats') as { tests: unknown }).tests).toBeNull()
})

test('wiring: a reload hours after the last turn, with no prompt since, still takes the readings back', async ($, on) => {
  const w = setup(on)
  keep(on, w)
  await w.clock.advance(3 * 60 * 60_000)
  await $.session.measure({ changed: ['context'] } as never)
  expect((w.last('stats') as { session: { turns: number } }).session.turns).toBe(3)
})

test('wiring: savvy agents that are not a list read as none at boot, and the tick stops when idle', async ($, on) => {
  const w = setup(on)
  keep(on, w, null, {} as never)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await done($, undefined)
  const idle = w.mine('tick').length
  await w.clock.advance(10_000)
  expect(w.mine('tick').length).toBe(idle)
})

// A reset replaces every per-conversation field and cancels both timers: each field gets a value of its own that fresh()
// never gives, and none may outlive the reset, or it leaks one conversation into the next. Called directly, so boot,
// which rewrites some fields at once, cannot hide a leak.
const markAll = () => {
  const marks = new Map<string, unknown>(), cancelled: string[] = []
  for (const key of Object.keys(fresh())) {
    const mark = key === 'ticker' || key === 'wake' ? { cancel: () => { cancelled.push(key) } } : { left: key }
    marks.set(key, mark)
    Object.assign(memory(), { [key]: mark })
  }
  return { marks, cancelled }
}
test('wiring: a reset replaces every per-conversation field and cancels both timers', () => {
  const was = memory(), { marks, cancelled } = markAll()
  reset()
  expect(memory()).not.toBe(was)
  expect(Object.keys(memory())).toEqual(Object.keys(fresh()))
  expect(Object.entries(memory()).filter(([k, v]) => v === marks.get(k)).map(([k]) => k)).toEqual([])
  expect(cancelled.sort()).toEqual(['ticker', 'wake'])
})

// Each conversation start runs that reset: the object is replaced and both timers cancelled.
const resets: [string, ($: $T) => Promise<unknown>][] = [
  ['session.start', $ => start($)],
  ['/clear', $ => $.classic.SessionStart({ source: 'clear' } as never)],
  ['/resume', $ => $.classic.SessionStart({ source: 'resume' } as never)],
]
for (const [name, fire] of resets)
  test(`wiring: ${name} resets the per-conversation memory`, async ($, on) => {
    // The harness loads its own copy of register.tsx; memory() reads this file's copy, so that copy is wired here. The
    // host refuses most of its $ calls (this test file makes none), which its hooks catch; a reset needs none of them.
    mock.clock(on, { now: T0 })
    // Wired at the bottom, this copy's next(e) has nothing beneath it: the engine's answer is given for the two it hands on.
    const beneath: Record<string, unknown> = { 'session.start': { cwd: '/' }, 'classic.SessionStart': {} }
    const wire = (event: string, ...rest: unknown[]) => {
      const handler = rest.pop() as ($: unknown, e: unknown, next: unknown) => unknown
      const answer = beneath[event]
      return (on as (...a: unknown[]) => unknown)(event, ...rest, answer === undefined ? handler : ($: unknown, e: unknown) => handler($, e, async () => answer))
    }
    register(wire as never, {} as never)
    await start($)
    const was = memory(), { cancelled } = markAll()
    await fire($)
    expect(memory()).not.toBe(was)
    expect(cancelled.sort()).toEqual(['ticker', 'wake'])
  })
