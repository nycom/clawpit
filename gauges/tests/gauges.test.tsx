import { test, expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]
type Node = { type: string; key?: string; props: Record<string, unknown>; text: string; children: unknown[] }

const T0 = Date.UTC(2026, 10, 21, 12, 0, 0)
const LIMITS = [{ kind: 'five_hour', percentUsed: 30, resetsAt: new Date(T0 + 3_600_000).toISOString() }, { kind: 'seven_day', percentUsed: 20 }]
const USAGE = { startedAt: T0, context: { window: 200_000, percent: 55 }, rateLimits: LIMITS, cost: { usd: 3 } }
const BAND = { bodyColumns: 120, hasSurvey: false, maxRows: 5 }

// The engine beneath the gauges: a frozen clock, a store in memory, a usage reading, a record of commands and atom writes.
const setup = (on: OnT, o: { store?: Record<string, unknown>; usage?: unknown; run?: (command: string) => unknown } = {}) => {
  const clock = mock.clock(on, { now: T0 })
  const store = new Map<string, unknown>(Object.entries(o.store ?? {}))
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => { store.set(e.key, e.value); return { value: undefined } })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  let usage = o.usage ?? USAGE, reads = 0
  on('session.usage', () => { reads += 1; return { value: usage as never } })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.measure', (_$, e) => ({ changed: e.changed ?? [] }))
  const commands: string[] = []
  // `run` answers a command in the test's place: it may hold it or throw.
  on('command.run', async (_$, e) => { commands.push(e.command); await o.run?.(e.command); return { text: '' } })
  const writes: { key: string; value: unknown }[] = []
  on('state.set', (_$, e, next) => { if (e.plugin === 'clawpit-gauges') writes.push({ key: e.key, value: e.value }); return next(e) })
  on('ui.render', (h, e) => h.ui.resolve(e).Box({ key: 'beneath', children: [] }))
  return { clock, store, commands, reads: () => reads, ticks: () => writes.filter(w => w.key === 'tick').length, setUsage: (u: unknown) => { usage = u },
    count: () => writes.length, last: (key: string) => writes.filter(w => w.key === key).at(-1)?.value }
}

const start = ($: $T, surface: 'desktop' | 'terminal' = 'desktop') => $.session.start({ cwd: '/', surface, isInteractive: true })
const band = ($: $T, surface: 'desktop' | 'terminal' = 'desktop', props: Partial<typeof BAND> = {}) =>
  $.ui.mount({ plugin: 'clawpit-gauges', surface, component: 'AbovePrompt', props: { ...BAND, ...props } as never })
type Band = Awaited<ReturnType<typeof band>>
const all = async (ui: Band) => (await ui.findAll({})) as unknown as Node[]
const keys = async (ui: Band) => (await all(ui)).flatMap(n => (n.key ? [n.key] : []))
const imageOf = (n?: Node) => (n?.type === 'Client' ? n.props.props : n?.props) as { source: string; alt: string; press?: string } | undefined
const image = async (ui: Band, key: string) => {
  const ns = await all(ui), box = ns.find(n => n.type === 'Box' && n.key === key)
  return imageOf(ns.find(n => n.type !== 'Box' && n.key === key) ?? (box?.children[0] as Node | undefined))
}
const pressAt = (ui: Band, key: string) => ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: key })

test('gauges: desktop draws the gauge columns and nothing of a crew; terminal and a survey pass through', async ($, on) => {
  setup(on)
  await start($)
  const desk = await band($)
  const k = await keys(desk)
  expect(k).toContain('clawpit-panel')
  for (const col of ['col-context', 'col-5h', 'col-7d', 'col-session']) expect(k).toContain(col)
  for (const crew of ['col-agents', 'col-plan', 'chips', 'plan-line', 'plan-bar', 'mascot']) expect(k).not.toContain(crew)
  await desk.unmount()
  for (const ui of [await band($, 'terminal'), await band($, 'desktop', { hasSurvey: true })]) {
    expect(await ui.find({ key: 'clawpit-panel' })).toBeUndefined()
    expect(await ui.find({ key: 'beneath' })).toBeDefined()
    await ui.unmount()
  }
})

test('gauges: the toggle steps everything, folded, one line and back; the size is stored and read at the next load', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  const alt = async () => (await image(ui, 'toggle'))!.alt
  expect(await alt()).toBe('Panel: gauges. Press twice for one line')
  await pressAt(ui, 'toggle'); expect(await alt()).toBe('Panel: gauges. Show one line'); expect(w.store.get('size')).toBe('gauges')
  await pressAt(ui, 'toggle'); expect(await alt()).toBe('Panel: one line. Show the gauges'); expect(w.store.get('size')).toBe('line')
  expect(await keys(ui)).toContain('line')
  await pressAt(ui, 'toggle'); expect(w.store.get('size')).toBe('full')
  await ui.unmount()
})

test('gauges: a stored size is drawn from the start', async ($, on) => {
  setup(on, { store: { size: 'line' } })
  await start($)
  const ui = await band($)
  expect(await keys(ui)).toContain('line')
  await ui.unmount()
})

test('gauges: context runs /context, the limits /usage, the chip /compact; the session column presses nothing', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  await pressAt(ui, 'col-context'); await pressAt(ui, 'col-5h'); await pressAt(ui, 'col-7d'); await pressAt(ui, 'compact')
  expect(w.commands).toEqual(['context', 'usage', 'usage', 'compact'])
  // Not pressable: a plain Svg, not a Client, so nothing to press.
  const ses = (await all(ui)).find(n => n.type === 'Box' && n.key === 'col-session')!.children[0] as Node
  expect(ses.type).toBe('Svg'); expect(imageOf(ses)!.press).toBeUndefined()
  expect(w.commands.length).toBe(4)
  await ui.unmount()
})

test('gauges: a turn ticks at 1 Hz; idle with limits shown, once a minute; idle with nothing timed, never', async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  let at = w.ticks()
  await w.clock.advance(3_000)
  expect(w.ticks() - at).toBe(3)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 3_000, isAborted: false, turnId: 'm',
    usage: { model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 1 } } as never)
  at = w.ticks()
  await w.clock.advance(59_000); expect(w.ticks()).toBe(at)
  await w.clock.advance(1_000); expect(w.ticks() - at).toBe(1)
})

test('gauges: with no limits and no tests, idle starts no tick at all', async ($, on) => {
  const w = setup(on, { usage: { ...USAGE, rateLimits: [] } })
  await start($)
  const at = w.ticks()
  await w.clock.advance(600_000)
  expect(w.ticks()).toBe(at)
})

test('gauges: a passing test run shows the tests column', async ($, on) => {
  setup(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '12 pass\n0 fail', stderr: '', interrupted: false } }) as never)
  await start($)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  const ui = await band($, 'desktop', { bodyColumns: 140 })
  expect(await keys(ui)).toContain('col-tests')
  await ui.unmount()
})

// The engine's settled rows, as AbovePromptList hands them over.
const row = (plugin: string, key: string) => ({ plugin, tree: { type: 'Box', props: { key }, children: [] } })
const list = async ($: $T, on: OnT, rows: ReturnType<typeof row>[]) => {
  let got: string[] = []
  on('ui.render', { component: 'AbovePromptList' } as never, (h: $T, e: { props: { rows: { plugin: string }[] } }) => {
    got = e.props.rows.map(r => r.plugin); return (h as never as { ui: { resolve: (e: unknown) => { Box: (p: unknown) => unknown } } }).ui.resolve(e).Box({ key: 'list', children: [] })
  })
  const ui = await $.ui.mount({ plugin: 'clawpit-gauges', surface: 'desktop', component: 'AbovePromptList', props: { ...BAND, rows } as never })
  await ui.unmount()
  return got
}

test('gauges: with a clawpit row in the band the gauges row steps out; every other row stays', async ($, on) => {
  expect(await list($, on, [row('clawpit', 'a'), row('clawpit-gauges', 'b'), row('savvy-progress', 'c')])).toEqual(['clawpit', 'savvy-progress'])
})

test('gauges: with no clawpit row the gauges row stays', async ($, on) => {
  expect(await list($, on, [row('skins', 'a'), row('clawpit-gauges', 'b')])).toEqual(['skins', 'clawpit-gauges'])
})

test('gauges: with animations off a moved reading draws no needle sweep', { options: { animations: false } }, async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  w.setUsage({ ...USAGE, context: { window: 200_000, percent: 80 } })
  await $.session.measure({ changed: ['context'] } as never)
  await ui.redraw({ ...BAND } as never)
  expect((await image(ui, 'col-context'))!.source).not.toMatch(/animation|transition/)
  await ui.unmount()
})

test('gauges: with animations on a moved reading sweeps its needle once', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  w.setUsage({ ...USAGE, context: { window: 200_000, percent: 80 } })
  await $.session.measure({ changed: ['context'] } as never)
  await ui.redraw({ ...BAND } as never)
  const src = (await image(ui, 'col-context'))!.source
  expect(src).toMatch(/animation|transition/); expect(src).not.toContain('infinite')
  await ui.unmount()
})

test('gauges: caught errors are counted in the toggle\'s alt', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  const caught = async () => Number(/\. (\d+) errors? caught, first in /.exec((await image(ui, 'toggle'))?.alt ?? '')?.[1] ?? 0)
  const before = await caught()
  w.setUsage({ ...USAGE, context: null })   // unreadable: each measure's usage read throws
  for (let i = 0; i < 3; i++) await $.session.measure({ changed: ['context'] } as never)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect(await caught()).toBe(before + 3)
  await ui.unmount()
})

type StatsW = { context: { turnsLeft: number | null } | null; turn: unknown; tests: unknown; session: Record<string, unknown> }
const DONE = (turnId: string, o: Record<string, unknown> = {}) => ({ reason: 'answer', answer: '', durationMs: 3_000, isAborted: false, turnId, ...o })
const FRESH = { lastTurnUsd: null, turns: 0, tokens: 0, agentMs: 0 }
const QUIET = { ...USAGE, rateLimits: [] }

const MSG = [{ role: 'user', text: 'summary', toolUses: [] }]
test('gauges: the compact chip sends once while it waits and not over a compaction; the compaction\'s own size shows at once', async ($, on) => {
  let release = () => {}
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, tokens: 180_000, percent: 90 } }, run: () => new Promise<void>(r => { release = r }) })
  // The engine installs the compaction after the hooks return: the usage still reads 90% here.
  on('session.compact', () => ({ messages: MSG, tokensAfter: 16_000 }) as never)
  await start($)
  const ui = await band($)
  const alt = async () => imageOf((await all(ui)).find(n => n.type === 'Box' && n.key === 'col-context')!.children[0] as Node)!.alt
  // The test types carry no timers; the runner has them. A macrotask lets the queued command run.
  const tick = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: (v?: unknown) => void, ms: number) => void }).setTimeout(r, 0))
  await pressAt(ui, 'compact'); await tick(); await pressAt(ui, 'compact'); await tick()
  expect(w.commands).toEqual(['compact'])
  await $.session.compact({ trigger: 'manual', messages: MSG } as never)
  expect(await alt()).toMatch(/\b8%/)
  w.setUsage({ ...USAGE, context: { window: 200_000, percent: 60 } })   // installed, before the next response: no real count
  release(); await tick()
  await pressAt(ui, 'compact'); await tick()
  expect(w.commands).toEqual(['compact'])   // the last thing in the conversation is a compaction
  w.setUsage({ ...USAGE, context: { window: 200_000, tokens: 150_000, percent: 75 } })   // refilled, with no prompt from the person
  await $.session.measure({ changed: ['context'] } as never)
  await pressAt(ui, 'compact'); await tick()
  expect(w.commands).toEqual(['compact', 'compact'])
  await ui.unmount()
})

test('gauges: after a compaction the person\'s own prompt makes the chip send again', async ($, on) => {
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, tokens: 180_000, percent: 90 } } })
  on('session.compact', () => ({ messages: MSG, tokensAfter: 120_000 }) as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  const ui = await band($)
  await $.session.compact({ trigger: 'auto', messages: MSG } as never)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual([])
  await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } } as never)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual(['compact'])
  await ui.unmount()
})

test('gauges: the compact chip looks sent after a press, failed when the compaction is skipped, and compacted when it stands', async ($, on) => {
  let release = () => {}, skip = true
  setup(on, { usage: { ...USAGE, context: { window: 200_000, tokens: 180_000, percent: 90 } }, run: () => new Promise<void>(r => { release = r }) })
  on('session.compact', () => (skip ? { skip: 'nothing to compact' } : { messages: MSG, tokensAfter: 150_000 }) as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  const ui = await band($)
  const chip = async () => imageOf((await all(ui)).find(n => n.key === 'compact'))!.alt
  const tick = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: (v?: unknown) => void, ms: number) => void }).setTimeout(r, 0))
  await pressAt(ui, 'compact'); await tick()
  expect(await chip()).toBe('Compact sent')
  await $.session.compact({ trigger: 'manual', messages: MSG } as never)
  expect(await chip()).toBe('Compact failed: nothing to compact. Runs /compact again')
  release(); await tick()
  expect(await chip()).toBe('Compact failed: nothing to compact. Runs /compact again')   // the command returns after its skipped compaction: still failed
  skip = false
  await $.session.compact({ trigger: 'manual', messages: MSG } as never)
  expect(await chip()).toBe('Compacted, waiting for the next reading')
  await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } } as never)
  expect(await chip()).toBe('Compact context: runs /compact')   // 75% after: the chip stays, calm
  await ui.unmount()
})

test('gauges: a /clear or a /resume starts the readings over; a compaction, a start-up and a branch keep them', async ($, on) => {
  const w = setup(on, { usage: QUIET })
  on('classic.SessionStart', () => ({}))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '12 pass\n0 fail', stderr: '', interrupted: false } }) as never)
  const stats = () => w.last('stats') as StatsW
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  w.setUsage({ ...QUIET, cost: { usd: 5 } })
  await $.turn.complete(DONE('m', { usage: { model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 1 } }) as never)
  expect(stats().session).toEqual({ costUsd: 5, lastTurnUsd: 2, turns: 1, tokens: 121, agentMs: 3_000, turnCosts: [2] })
  expect(stats().tests).not.toBeNull()
  const writes = w.count()
  const kept = await $.classic.SessionStart({ source: 'compact' })
  await $.classic.SessionStart({ source: 'startup' })
  await $.classic.SessionStart({ source: 'fork' })
  expect(w.count()).toBe(writes)
  w.setUsage({ ...QUIET, cost: { usd: 0 } })
  expect(await $.classic.SessionStart({ source: 'clear' })).toEqual(kept)
  expect(stats().session).toEqual({ costUsd: 0, ...FRESH })
  expect(stats().turn).toBeNull()
  expect(stats().tests).toBeNull()
  const at = w.ticks()
  await w.clock.advance(600_000)
  expect(w.ticks()).toBe(at)
  await $.turn.start({ text: 'go', turnId: 'n' } as never)
  await $.turn.complete(DONE('n') as never)
  expect(stats().session.turns).toBe(1)
  w.setUsage({ ...QUIET, cost: { usd: 7 } })
  await $.classic.SessionStart({ source: 'resume' })
  expect(stats().session).toEqual({ costUsd: 7, ...FRESH })
})

test('gauges: the context history starts over on a /clear, not on a compaction', async ($, on) => {
  const breakdown = { percentage: 30, totalTokens: 60_000, rawMaxTokens: 200_000, isAutoCompactEnabled: false, categories: [] }
  const context = { window: 200_000, percent: 30, tokens: 60_000, breakdown }
  const w = setup(on, { usage: { ...USAGE, context } })
  on('classic.SessionStart', () => ({}))
  const turnsLeft = () => (w.last('stats') as StatsW).context?.turnsLeft
  let n = 0
  const turnAt = async (totalTokens: number) => {
    breakdown.totalTokens = totalTokens; context.tokens = totalTokens
    await $.session.measure({ changed: ['context'] } as never)
    await $.turn.start({ text: 'go', turnId: `t${++n}` } as never)
    await $.turn.complete(DONE(`t${n}`) as never)
  }
  await start($)
  for (const t of [60_000, 70_000, 80_000]) await turnAt(t)
  expect(turnsLeft()).toBe(12)
  await $.classic.SessionStart({ source: 'compact' })
  await turnAt(90_000)
  expect(turnsLeft()).toBe(11)
  await $.classic.SessionStart({ source: 'clear' })
  expect(turnsLeft()).toBeNull()
  await turnAt(100_000)
  expect(turnsLeft()).toBeNull()
})

test('gauges: a measure that names only figures the gauges do not draw reads nothing; no list reads all', async ($, on) => {
  const w = setup(on)
  await start($)
  const before = { reads: w.reads(), writes: w.count() }
  await $.session.measure({ changed: ['promptCache'] } as never)
  expect({ reads: w.reads(), writes: w.count() }).toEqual(before)
  for (const changed of [['context'], ['rateLimits'], ['cost', 'promptCache']]) {
    const n = w.reads()
    await $.session.measure({ changed } as never)
    expect(w.reads()).toBe(n + 1)
  }
  // An engine that sends no list: everything is read.
  const n = w.reads()
  await $.session.measure({} as never)
  expect(w.reads()).toBe(n + 1)
})

test('gauges: a session swap runs what is beneath first, while the old readings stand, and hands on its answer as it is', async ($, on) => {
  const w = setup(on, { usage: QUIET })
  const seen: [string, unknown][] = []
  on('classic.SessionStart', (_$, e) => { seen.push([e.source, (w.last('stats') as StatsW).session.turns]); return { additionalContext: [`beneath ${e.source}`] } })
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.turn.complete(DONE('m') as never)
  for (const source of ['compact', 'clear', 'resume'] as const) expect(await $.classic.SessionStart({ source })).toEqual({ additionalContext: [`beneath ${source}`] })
  expect(seen).toEqual([['compact', 1], ['clear', 1], ['resume', 0]])
})
