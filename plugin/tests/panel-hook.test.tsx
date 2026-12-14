import { test, expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]
type Node = { type: string; key?: string; props: Record<string, unknown>; text: string; children: unknown[] }

const T0 = Date.UTC(2026, 10, 21, 12, 0, 0)
const USAGE = { startedAt: T0, context: { window: 200_000 }, rateLimits: [], cost: { usd: 1 } }
const BAND = { bodyColumns: 120, hasSurvey: false, maxRows: 5 }

// The engine beneath clawpit: a frozen clock, a store in memory, the answers each event needs,
// a record of every atom write and of every command run.
const setup = (on: OnT, o: { store?: Record<string, unknown>; usage?: unknown; surfaces?: string[]; run?: (command: string) => unknown } = {}) => {
  const clock = mock.clock(on, { now: T0 })
  const store = new Map<string, unknown>(Object.entries(o.store ?? {}))
  const storeSets: string[] = []
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => { storeSets.push(e.key); store.set(e.key, e.value); return { value: undefined } })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.usage', () => ({ value: (o.usage ?? USAGE) as never }))
  if (o.surfaces) { const surfaces = o.surfaces; on('session.surfaces', () => ({ value: surfaces as never })) }
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  let agent = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `w${++agent}` }))
  const opens: string[] = []
  on('ui.open', (_$, e) => { opens.push(e.id); return { value: { isPlaced: true } } })
  const commands: string[] = []
  // `run` answers a command in the test's place: it may hold it or throw.
  on('command.run', async (_$, e) => { commands.push(e.command); await o.run?.(e.command); return { text: '' } })
  const writes: { plugin: string; key: string; value: unknown }[] = []
  on('state.set', (_$, e, next) => { writes.push({ plugin: e.plugin, key: e.key, value: e.value }); return next(e) })
  const mine = () => writes.filter(w => w.plugin === 'clawpit').length
  const last = (key: string) => writes.filter(w => w.plugin === 'clawpit' && w.key === key).at(-1)?.value
  // The engine's own drawing of the band, keyed so a test can tell whether it is kept.
  on('ui.render', (h, e) => h.ui.resolve(e).Box({ key: 'beneath', children: [] }))
  return { clock, store, storeSets, commands, mine, last, opens }
}

const start = ($: $T, surface: 'desktop' | 'terminal' = 'desktop') => $.session.start({ cwd: '/', surface, isInteractive: true })
const band = ($: $T, surface: 'desktop' | 'terminal' = 'desktop', props: Partial<typeof BAND> = {}) =>
  $.ui.mount({ plugin: 'clawpit', surface, component: 'AbovePrompt', props: { ...BAND, ...props } as never })
const spawn = ($: $T, description: string) =>
  $.agent.spawn({ tool_use_id: description, prompt: '', description, subagentType: 'implementer', provider: 'claude', parentModel: 'x', background: false, fork: false } as never)
type Band = Awaited<ReturnType<typeof band>>
const all = async (ui: Band) => (await ui.findAll({})) as unknown as Node[]
const columns = async (ui: Band) => (await all(ui)).filter(n => n.type === 'Box' && n.key?.startsWith('col-')).map(n => n.key!.slice(4))
// An image's own props: a Svg's, or what a Client hands its module.
const imageOf = (n?: Node) => (n?.type === 'Client' ? n.props.props : n?.props) as { source: string; alt: string } | undefined
// A drawn Svg carries no key, so a column's image is found as the only child of its keyed Box.
const image = async (ui: Band, key: string) => {
  const ns = await all(ui), box = ns.find(n => n.type === 'Box' && n.key === key)
  return imageOf(ns.find(n => n.type !== 'Box' && n.key === key) ?? (box?.children[0] as Node | undefined))
}

// savvy-progress as clawpit sees it: a run per spawn in its agents atom, any list set through a
// test-only tool, and its band, which stands down while clawpit's takeover atom is true.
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
    on('tool.call', { tool: 'savvy-set' }, async ($, e) => {
      await $.state.set(ref, (e as unknown as { runs: never }).runs)
      return { result: {} } as never
    })
    on('tool.call', { tool: 'savvy-need' as never }, async ($, e) => {
      await $.state.set({ plugin: 'savvy-progress', key: 'need' }, (e as unknown as { need: never }).need)
      return { result: {} } as never
    })
    on('tool.call', { tool: 'savvy-flow' }, async ($, e) => {
      await $.state.set({ plugin: 'savvy-progress', key: 'flow' }, (e as unknown as { flow: never }).flow)
      return { result: {} } as never
    })
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if ((await $.state.get({ plugin: 'clawpit', key: 'takeover' })).value === true) return next(e)
      return $.ui.resolve(e).Button({ key: 'savvy-agents', label: '1 agent', onPress: () => {} })
    })
  },
}

test('panel hook: desktop draws the panel root; terminal and a survey pass through', async ($, on) => {
  setup(on)
  await start($)
  const desk = await band($)
  const panel = await desk.find({ key: 'clawpit-panel' })
  expect(panel?.type).toBe('Box')
  // Since engine 2.1.325 each plugin answers its own AbovePrompt ask and the engine stacks the rows, so this test's own
  // row (plugin `test`) sits beside clawpit's panel; clawpit can't hide it, it only must not draw it inside its own.
  expect(JSON.stringify(panel)).not.toContain('"beneath"')
  await desk.unmount()
  for (const ui of [await band($, 'terminal'), await band($, 'desktop', { hasSurvey: true })]) {
    expect(await ui.find({ key: 'clawpit-panel' })).toBeUndefined()
    expect(await ui.find({ key: 'beneath' })).toBeDefined()
    await ui.unmount()
  }
})

test('panel hook: bodyColumns sets the column count', async ($, on) => {
  const limits = [{ kind: 'five_hour', percentUsed: 60, resetsAt: new Date(T0 + 3_600_000).toISOString() }, { kind: 'seven_day', percentUsed: 60 }]
  setup(on, { usage: { ...USAGE, rateLimits: limits } })
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '12 pass\n0 fail', stderr: '', interrupted: false } }) as never)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  const ui = await band($, 'desktop', { bodyColumns: 46 })
  expect(await columns(ui)).toEqual(['context', '5h', '7d'])
  await ui.redraw({ ...BAND, bodyColumns: 88 } as never)
  expect(await columns(ui)).toEqual(['context', '5h', '7d', 'session', 'turn', 'tests'])
  await ui.unmount()
})

const pressAt = (ui: Band, key: string) => ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: key })

const prompt = ($: $T, kind: string) => $.prompt.submit({ text: 'go', wait: false, origin: { kind } } as never)
const MSG = [{ role: 'user', text: 'summary', toolUses: [] }]
const compact = ($: $T) => $.session.compact({ trigger: 'manual', messages: MSG } as never)

// A core compaction as the engine reports it: the summary, and its size after.
const compacted = (tokensAfter?: number) => () => ({ messages: MSG, ...(tokensAfter === undefined ? {} : { tokensAfter }) }) as never
// /compact held until the test lets it go, as the engine holds it until the session is idle.
const held = () => {
  const sent = { release: () => {}, run: (command: string) => (command === 'compact' ? new Promise<void>(r => { sent.release = r }) : undefined) }
  return sent
}
// The test types carry no timers; the runner has them. A macrotask lets a queued command run.
const settle = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: (v?: unknown) => void, ms: number) => void }).setTimeout(r, 0))

test('panel hook: in alarm the compact chip sends /compact once while it waits; the context column still runs /context', async ($, on) => {
  const sent = held()
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 92 } }, run: sent.run })
  const n = () => w.commands.filter(c => c === 'compact').length
  await start($)
  const ui = await band($)
  expect(((await ui.find({ key: 'compact' })) as unknown as Node).type).toBe('Client')
  await pressAt(ui, 'compact'); await settle(); await pressAt(ui, 'compact'); await settle()
  expect(n()).toBe(1)   // already sent: a second press sends nothing
  sent.release(); await settle()
  await pressAt(ui, 'compact'); await settle()
  expect(n()).toBe(2)   // it ran and nothing compacted: the chip sends again
  await pressAt(ui, 'col-context')
  expect(w.commands).toEqual(['compact', 'compact', 'context'])
  await ui.unmount()
})

test('panel hook: a compact that fails or is skipped leaves the chip pressable', async ($, on) => {
  let fail = true, skip = true
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 92 } }, run: () => { if (fail) throw new Error('refused') } })
  on('session.compact', () => (skip ? { skip: 'nothing to compact' } : { messages: MSG }) as never)
  await start($)
  const ui = await band($)
  await pressAt(ui, 'compact')
  await settle()
  fail = false
  await pressAt(ui, 'compact'); await settle()
  expect(w.commands).toEqual(['compact', 'compact'])   // the failed one left the chip pressable
  await compact($)
  await pressAt(ui, 'compact'); await settle()
  expect(w.commands).toEqual(['compact', 'compact', 'compact'])   // so did a skipped compaction
  skip = false
  await compact($)
  await pressAt(ui, 'compact'); await settle()
  expect(w.commands).toEqual(['compact', 'compact', 'compact'])   // a compaction that stands: nothing more to send
  await ui.unmount()
})

// The chip looks sent from the press until the compaction is read, and failed when the command throws or the
// compaction is skipped: a press retries; a changed reading or a compaction clears it (2026-12-14).
test('panel hook: after a press the chip looks sent, then compacted until the next reading or prompt', async ($, on) => {
  const sent = held()
  setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 92 } }, run: sent.run })
  on('session.compact', compacted(150_000))   // 75% after: the chip stays
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  const ui = await band($)
  const alt = async () => (await image(ui, 'compact'))!.alt
  expect(await alt()).toContain('Compact context now')
  await pressAt(ui, 'compact'); await settle()
  expect(await alt()).toBe('Compact sent')
  await compact($)
  expect(await alt()).toBe('Compacted, waiting for the next reading')
  sent.release(); await settle()
  expect(await alt()).toBe('Compacted, waiting for the next reading')   // the reread has no real count yet
  await prompt($, 'composer')
  expect(await alt()).toContain('Compact context now')
  await ui.unmount()
})

test('panel hook: a failed or skipped compact shows on the chip until a retry, a changed reading or a compaction', async ($, on) => {
  let fail = true, skip = true
  const usage = { ...USAGE, context: { window: 200_000, tokens: 184_000, percent: 92 } as Record<string, unknown> }
  const w = setup(on, { usage, run: () => { if (fail) throw new Error('refused') } })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.compact', () => (skip ? { skip: 'nothing to compact' } : { messages: MSG, tokensAfter: 150_000 }) as never)
  await start($)
  const ui = await band($)
  const alt = async () => (await image(ui, 'compact'))!.alt
  await pressAt(ui, 'compact'); await settle()
  expect(await alt()).toMatch(/^Compact failed: .+\. Runs \/compact again$/)   // the reason as the engine reports the throw
  fail = false
  await pressAt(ui, 'compact'); await settle()
  expect(w.commands).toEqual(['compact', 'compact'])   // a press retries
  expect(await alt()).toContain('Compact context now')
  await compact($)
  expect(await alt()).toBe('Compact failed: nothing to compact. Runs /compact again')
  await $.session.measure({ changed: ['context'] } as never)
  expect(await alt()).toContain('Compact failed')   // the same reading
  usage.context = { window: 200_000, tokens: 186_000, percent: 93 }
  await $.session.measure({ changed: ['context'] } as never)
  expect(await alt()).toContain('Compact context now')   // a reading that changed
  await compact($)
  expect(await alt()).toContain('Compact failed')
  skip = false
  await compact($)
  expect(await alt()).toBe('Compacted, waiting for the next reading')   // a compaction that stands
  await ui.unmount()
})

// In the engine's order the compaction runs inside the held /compact: its skip lands first, then the command returns and
// the window is read again. The same reading keeps the failure; the reason's own full stop is not doubled.
test('panel hook: a skip inside the held /compact still reads failed once the command returns', async ($, on) => {
  const sent = held()
  setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 92 } }, run: sent.run })
  on('session.compact', () => ({ skip: 'The conversation changed. Try again.' }) as never)
  await start($)
  const ui = await band($)
  const alt = async () => (await image(ui, 'compact'))!.alt
  await pressAt(ui, 'compact'); await settle()
  expect(await alt()).toBe('Compact sent')
  await compact($)
  sent.release(); await settle()
  expect(await alt()).toBe('Compact failed: The conversation changed. Try again. Runs /compact again')
  await ui.unmount()
})

test('panel hook: a compaction shows its own size at once, though the usage still reads the old window', async ($, on) => {
  // The engine installs the compaction after the hooks return, so a read inside the hook still sees 92%.
  const usage = { ...USAGE, context: { window: 200_000, tokens: 184_000, percent: 92 } as Record<string, unknown> }
  setup(on, { usage })
  on('session.compact', compacted(18_000))
  await start($)
  const ui = await band($)
  const value = async () => (await image(ui, 'col-context'))!.alt
  expect(await value()).toContain('92%')
  await compact($)
  expect(await value()).toContain('9%')
  expect(await value()).not.toContain('92%')
  expect(await ui.find({ key: 'compact' })).toBeUndefined()
  await ui.unmount()
})

test('panel hook: after an auto compaction the chip waits until the window refills, a prompt or not', async ($, on) => {
  const usage = { ...USAGE, context: { window: 200_000, tokens: 184_000, percent: 92 } as Record<string, unknown> }
  const w = setup(on, { usage })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.compact', compacted(110_000))
  await start($)
  const ui = await band($)
  await $.session.compact({ trigger: 'auto', messages: MSG } as never)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual([])   // the last thing in the conversation is a compaction (55%): nothing to send
  const bd = (totalTokens: number) => ({ percentage: totalTokens / 2_000, totalTokens, rawMaxTokens: 200_000, isAutoCompactEnabled: false, categories: [] })
  usage.context = { window: 200_000, breakdown: bd(110_000) }   // installed: no real count until the next response
  await $.session.measure({ changed: ['context'] } as never)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual([])
  usage.context = { window: 200_000, tokens: 130_000, percent: 65, breakdown: bd(130_000) }   // the same turn worked on: the window refilled
  await $.session.measure({ changed: ['context'] } as never)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual(['compact'])
  await ui.unmount()
})

test('panel hook: after a compaction the person\'s own prompt makes the chip send again', async ($, on) => {
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, tokens: 184_000, percent: 92 } } })
  on('session.compact', compacted(120_000))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await start($)
  const ui = await band($)
  await compact($)
  await prompt($, 'task-notification')
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual([])   // a notification is not the person
  await prompt($, 'composer')
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual(['compact'])
  await ui.unmount()
})

test('panel hook: from 50% context the compact chip runs /compact once per press', async ($, on) => {
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 60 } } })
  await start($)
  const ui = await band($)
  await pressAt(ui, 'compact')
  expect(w.commands).toEqual(['compact'])
  await ui.unmount()
})

test('panel hook: below 50% context there is no compact chip', async ($, on) => {
  setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 49 } } })
  await start($)
  const ui = await band($)
  expect(await ui.find({ key: 'compact' })).toBeUndefined()
  await ui.unmount()
})

test('panel hook: a press on the 5h or 7d column runs /usage, on the context column /context; nothing else changes', async ($, on) => {
  const limits = [{ kind: 'five_hour', percentUsed: 60, resetsAt: new Date(T0 + 3_600_000).toISOString() }, { kind: 'seven_day', percentUsed: 60 }]
  const w = setup(on, { usage: { ...USAGE, context: { window: 200_000, percent: 30 }, rateLimits: limits } })
  await start($)
  const ui = await band($)
  const before = { writes: w.mine(), sets: w.storeSets.length }
  for (const key of ['col-5h', 'col-7d', 'col-context']) await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: key })
  expect(w.commands).toEqual(['usage', 'usage', 'context'])
  expect({ writes: w.mine(), sets: w.storeSets.length }).toEqual(before)
  await ui.unmount()
})

test('panel hook: a throwing draw shows the failure line, not a blank', async ($, on) => {
  setup(on)
  // A ui atom no version of clawpit writes: the drawing throws on it.
  on('state.get', { plugin: 'clawpit', key: 'ui' }, () => ({ value: { value: null, version: 1 } }) as never)
  await start($)
  const ui = await band($)
  expect(await ui.find({ key: 'clawpit-panel' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: 'clawpit could not draw this panel: throw' }))?.text).toBe('clawpit could not draw this panel: throw')
  await ui.unmount()
})

// The kit asks one chain over every plugin for the band (no `e.plugin`), where a session asks each plugin
// for its own row; so savvy loads above clawpit here, or clawpit's answer would hide savvy's row either way.
test('panel hook: savvy\'s band stays out while takeover is true', { plugins: [{ ...savvy, tier: 'prepend' }] }, async ($, on) => {
  setup(on)
  await start($, 'terminal')
  const term = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'AbovePrompt', props: BAND as never })
  expect(await term.find({ key: 'savvy-agents' })).toBeDefined()
  await term.unmount()
  await start($)
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'AbovePrompt', props: BAND as never })
  expect(await ui.find({ key: 'savvy-agents' })).toBeUndefined()
  expect(await ui.find({ key: 'clawpit-panel' })).toBeDefined()
  await ui.unmount()
})

// What a tool call left on the agent's chip: its crab's prop, by the prop's own fill.
const PROP_FILL = { read: '#fffdf5', write: '#2b4aa8', search: '#2b4fa8' }
const propOn = (source = '') => Object.entries(PROP_FILL).filter(([, fill]) => source.includes(fill)).map(([prop]) => prop)

test('wiring: an agent\'s tool call sets that agent\'s activity, a main one the main\'s', { plugins: [savvy] }, async ($, on) => {
  const w = setup(on)
  on('tool.call', () => ({ result: {} }) as never)
  await start($)
  await spawn($, 'fix the cache')
  const ui = await band($)
  expect(propOn((await image(ui, 'chip-w1'))?.source)).toEqual([])
  await $.tool.call({ tool: 'Read', file_path: '/src/cache.ts', agentId: 'w1' } as never)
  await w.clock.advance(1_000)
  expect(propOn((await image(ui, 'chip-w1'))?.source)).toEqual(['read'])
  // The main loop's edit is the main's: the agent's chip keeps its own activity.
  await $.tool.call({ tool: 'Edit', file_path: '/src/main.ts', old_string: 'a', new_string: 'b' } as never)
  await w.clock.advance(1_000)
  expect(propOn((await image(ui, 'chip-w1'))?.source)).toEqual(['read'])
  await $.tool.call({ tool: 'Grep', pattern: 'ttl', agentId: 'w1' } as never)
  await w.clock.advance(1_000)
  expect(propOn((await image(ui, 'chip-w1'))?.source)).toEqual(['search'])
  await ui.unmount()
})

test('wiring: a test run shows the tests stat, and the next edit clears it', async ($, on) => {
  const w = setup(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '3 passed, 1 failed', interrupted: false } }) as never)
  on('tool.call', { tool: 'Edit' }, () => ({ result: { structuredPatch: [], type: 'update' } }) as never)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const ui = await band($)
  expect(await columns(ui)).not.toContain('tests')
  await $.tool.call({ tool: 'Bash', command: 'npx vitest run' } as never)
  await w.clock.advance(1_000)
  expect(await columns(ui)).toContain('tests')
  expect((await image(ui, 'col-tests'))?.alt).toMatch(/^tests: 1 failed/)
  await $.tool.call({ tool: 'Edit', file_path: '/src/a.ts', old_string: 'a', new_string: 'b' } as never)
  await w.clock.advance(1_000)
  expect(await columns(ui)).not.toContain('tests')
  await ui.unmount()
})

test('wiring: savvy absent: the views still build, with the empty crew', async ($, on) => {
  setup(on)
  await start($)
  const ui = await band($)
  expect(await columns(ui)).toEqual(['context', 'session'])
  expect(await ui.find({ key: 'chips' })).toBeUndefined()
  expect(await ui.find({ key: 'mascot' })).toBeUndefined()
  await ui.unmount()
})

// ponytail as clawpit sees it: its band atom, written once the test asks.
const ponytail = {
  name: 'ponytail',
  register(on: OnT) {
    on('tool.call', { tool: 'ponytail-set' }, async $ => {
      await $.state.set({ plugin: 'ponytail', key: 'band' }, { reused: ['a', 'b'], created: ['c'], openCallers: ['src/cache.ts:get'] } as never)
      return { result: {} } as never
    })
  },
}

test('wiring: ponytail absent gives code null; its band atom gives reuse and callers', { plugins: [ponytail] }, async ($, on) => {
  setup(on)
  await start($)
  const ui = await band($, 'desktop', { bodyColumns: 88 })
  expect(await columns(ui)).toEqual(['context', 'session'])
  await $.tool.call({ tool: 'ponytail-set' } as never)
  expect(await columns(ui)).toEqual(['context', 'session', 'reuse', 'callers'])
  expect((await image(ui, 'col-reuse'))?.alt).toBe('reuse: 67%, 2 used · 1 new')
  expect((await image(ui, 'col-callers'))?.alt).toBe('callers: 1 open, src/cache.ts:get')
  await ui.unmount()
})

const SIZE_ALT = /^Panel: (everything|agents folded|one line)/
const sizeOf = async (ui: Band) => (await image(ui, 'toggle'))?.alt.match(SIZE_ALT)?.[1]

test('wiring: the size press cycles and persists; a bad stored size is full', async ($, on) => {
  const w = setup(on, { store: { size: 'huge' } })
  await start($)
  const ui = await band($)
  expect(await sizeOf(ui)).toBe('everything')
  await ui.post({ press: 'size' }, { in: 'toggle' })
  expect(await sizeOf(ui)).toBe('agents folded')
  expect(w.store.get('size')).toBe('gauges')
  await ui.post({ press: 'size' }, { in: 'toggle' })
  expect(await sizeOf(ui)).toBe('one line')
  expect(w.store.get('size')).toBe('line')
  await ui.post({ press: 'size' }, { in: 'toggle' })
  expect(await sizeOf(ui)).toBe('everything')
  expect(w.store.get('size')).toBe('full')
  await ui.unmount()
})

// A plugin reload's session.start can come after other observers: the first observer does the start-up work.
test('wiring: without session.start, the first observer on a desktop session sets takeover and restores the stored size', async ($, on) => {
  const w = setup(on, { store: { size: 'gauges' }, surfaces: ['desktop'] })
  const ui = await band($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect(w.last('takeover')).toBe(true)
  expect(await sizeOf(ui)).toBe('agents folded')
  await ui.unmount()
})

test('wiring: an unknown press is ignored and answered {}', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  const before = { writes: w.mine(), sets: w.storeSets.length, tree: JSON.stringify(await ui.drawn()) }
  for (const data of [null, 7, 'size', { press: 7 }, { press: 'nope' }, { press: 'row:' }, { press: 'kids:' }, { other: 'size' }])
    await ui.post(data as never, { in: 'toggle' })
  expect({ writes: w.mine(), sets: w.storeSets.length, tree: JSON.stringify(await ui.drawn()) }).toEqual(before)
  await ui.unmount()
})

test('wiring: ten minutes after the turn ends the view is no longer armed', { plugins: [savvy], timeoutMs: 30_000 }, async ($, on) => {
  const w = setup(on)
  await start($)
  const failed = { id: 'w1', agentId: 'w1', type: 'implementer', description: 'fix the cache', model: 'claude-opus-5-5', status: 'failed', heldDone: true, startedAt: T0, endedAt: T0 + 60_000, contextTokens: 0, contextMax: 1, costUsd: 0 }
  await $.tool.call({ tool: 'savvy-set', runs: [failed] } as never)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1_000, isAborted: false, turnId: 'm' } as never)
  const ui = await band($)
  const pulsing = async () => (await image(ui, 'chips-alert'))!.source.includes('class="s-halo35 pulse"')
  expect(await pulsing()).toBe(true)
  await w.clock.advance(599_999)
  expect(await pulsing()).toBe(true)
  await w.clock.advance(1)
  expect(await pulsing()).toBe(false)
  await ui.unmount()
})

test('wiring: a need pulses through the turn and ten idle minutes after it, then goes still; a new turn re-arms it', { plugins: [savvy], timeoutMs: 30_000 }, async ($, on) => {
  const w = setup(on)
  await start($)
  const waiting = { id: 'w1', agentId: 'w1', type: 'implementer', description: 'fix the cache', model: 'claude-opus-5-5', status: 'running', blocked: 'Keep the old key?', startedAt: T0, contextTokens: 0, contextMax: 1, costUsd: 0 }
  await $.tool.call({ tool: 'savvy-set', runs: [waiting] } as never)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  const ui = await band($)
  const pulsing = async () => (await image(ui, 'chips-alert'))!.source.includes('class="s-halo35 pulse"')
  expect(await pulsing()).toBe(true)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1_000, isAborted: false, turnId: 'm' } as never)
  await w.clock.advance(599_000)
  expect(await pulsing()).toBe(true)
  // The tick that runs while the agent waits redraws the chip still; it stays red with its question.
  await w.clock.advance(2_000)
  expect(await pulsing()).toBe(false)
  expect((await image(ui, 'chips-alert'))!.source).toContain('class="red"')
  await $.turn.start({ text: 'go', turnId: 'n' } as never)
  expect(await pulsing()).toBe(true)
  await ui.unmount()
})

test('wiring: a need that arrives eleven idle minutes after the turn beats from its arrival, then goes still ten minutes later', { plugins: [savvy], timeoutMs: 30_000 }, async ($, on) => {
  const w = setup(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1_000, isAborted: false, turnId: 'm' } as never)
  const ui = await band($)
  await w.clock.advance(11 * 60_000)
  // It appeared half a minute before savvy wrote it, so its window ends between two minute ticks.
  await $.tool.call({ tool: 'savvy-need', need: { text: 'Which branch?', since: T0 + 11 * 60_000 - 30_000 } } as never)
  const pulsing = async () => (await image(ui, 'chips-alert'))!.source.includes('class="s-halo35 pulse"')
  expect(await pulsing()).toBe(true)
  await w.clock.advance(569_000)
  expect(await pulsing()).toBe(true)
  // The redraw at the need's own expiry draws it still, red with its question, before the minute tick comes round.
  await w.clock.advance(1_000)
  expect(await pulsing()).toBe(false)
  expect((await image(ui, 'chips-alert'))!.source).toContain('class="red"')
  await ui.unmount()
})

test('wiring: the needle sweeps on the draw after the context moves, and a redraw past the sweep draws it still', async ($, on) => {
  const usage = { ...USAGE, context: { window: 200_000, percent: 30 } }
  const w = setup(on, { usage })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)   // the 1 Hz tick keeps redrawing
  const ui = await band($)
  const needle = async () => (await image(ui, 'col-context'))!.source
  expect(await needle()).not.toContain('animation:')
  usage.context.percent = 58
  await $.session.measure({ changed: ['context'] } as never)
  expect(await needle()).toContain('animation:')
  await w.clock.advance(1_000)
  expect(await needle()).not.toContain('animation:')
  await ui.unmount()
})

test('wiring: the plan bar grows when the plan first shows, not again when a task changes later', { plugins: [savvy] }, async ($, on) => {
  const w = setup(on)
  await start($)
  const run = (id: string, description: string, o: Record<string, unknown> = {}) =>
    ({ id, agentId: id, type: 'implementer', description, model: 'claude-opus-5-5', status: 'running', startedAt: T0, contextTokens: 0, contextMax: 1, costUsd: 0, stepDone: 1, stepTotal: 4, ...o })
  await $.tool.call({ tool: 'savvy-set', runs: [run('w1', 'fix the cache'), run('w2', 'write the docs')] } as never)
  await $.tool.call({ tool: 'savvy-flow', flow: { title: 'Cache', total: 2, done: 0, phase: 'delegate', isFinished: false, tasks: [{ title: 'fix the cache' }, { title: 'write the docs' }] } } as never)
  const ui = await band($)
  // A still Svg carries no key: the plan bar is the image whose alt lists the tasks.
  const bar = async () => (await all(ui)).map(imageOf).find(p => p?.alt?.startsWith('tasks: '))!.source
  const grows = async () => /class="[^"]* grow"/.test(await bar())
  expect(await grows()).toBe(true)
  await w.clock.advance(1_000)
  await $.tool.call({ tool: 'savvy-set', runs: [run('w1', 'fix the cache', { stepDone: 3 }), run('w2', 'write the docs')] } as never)
  expect(await bar()).toContain('fix the cache in progress')
  expect(await grows()).toBe(false)
  await ui.unmount()
})

test('image: a left press posts its press; no press prop posts nothing', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($)
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'right', in: 'toggle' })
  expect(await sizeOf(ui)).toBe('everything')
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'toggle' })
  expect(await sizeOf(ui)).toBe('agents folded')
  await ui.key({ key: 'return', in: 'toggle' })
  expect(await sizeOf(ui)).toBe('one line')
  await ui.key({ key: ' ', in: 'toggle' })
  await ui.key({ key: 'a', in: 'toggle' })
  expect(await sizeOf(ui)).toBe('everything')
  // The context dial presses /context: pointer and key run it and change no state.
  const writes = w.mine(), sets = w.storeSets.length
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'col-context' })
  await ui.key({ key: 'return', in: 'col-context' })
  expect([w.mine(), w.storeSets.length]).toEqual([writes, sets])
  expect(w.commands).toEqual(['context', 'context'])
  await ui.unmount()
})

test('panel hook: pressing a chip opens the Agents pane', { plugins: [savvy] }, async ($, on) => {
  const { opens } = setup(on), closes: string[] = []
  on('ui.close', (_$, e) => { closes.push(e.id); return { value: undefined } as never })
  await start($)
  const run = (id: string, o: Record<string, unknown> = {}) =>
    ({ id, agentId: id, type: 'implementer', description: `worker ${id}`, model: 'm', status: 'running', startedAt: T0, contextTokens: 0, contextMax: 1, costUsd: 0, ...o })
  // An alert, three walkers, still chips, and more than two rows hold, so a '+N more' chip.
  const runs = [run('a0', { blocked: 'Which schema?' }), ...Array.from({ length: 40 }, (_, i) => run(`r${i}`))]
  await $.tool.call({ tool: 'savvy-set', runs } as never)
  const ui = await band($, 'desktop', { bodyColumns: 60 })
  const chips = (await all(ui)).filter(n => n.key === 'chips-alert' || n.key === 'chip-more' || n.key?.startsWith('chip-r'))
  expect(chips.map(n => n.key)).toEqual(expect.arrayContaining(['chips-alert', 'chip-more']))
  // Two walkers while someone needs you, so still chips are there too.
  expect(chips.filter(n => n.key?.startsWith('chip-r')).length).toBeGreaterThan(2)
  expect(chips.every(n => n.type === 'Client')).toBe(true)
  for (const n of chips) {
    const before = opens.length
    await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: n.key! })
    expect(opens.slice(before)).toEqual(['clawpit-agents'])
  }
  expect(closes).toEqual([])
  await ui.unmount()
})

test('panel hook: a chip press opens the Agents pane with that agent\'s drawer open; the alert image presses the chip under the pointer', { plugins: [savvy] }, async ($, on) => {
  const w = setup(on), closes: string[] = []
  on('ui.close', (_$, e) => { closes.push(e.id); return { value: undefined } as never })
  await start($)
  const run = (id: string, o: Record<string, unknown> = {}) =>
    ({ id, agentId: id, type: 'implementer', description: `worker ${id}`, model: 'm', status: 'running', startedAt: T0, contextTokens: 0, contextMax: 1, costUsd: 0, ...o })
  await $.tool.call({ tool: 'savvy-set', runs: [run('a0', { blocked: 'Which schema?' }), run('a1', { blocked: 'Which port?' }), run('r1')] } as never)
  const ui = await band($)
  const press = async (key: string, x = 0) => { const n = w.opens.length; await ui.pointer({ type: 'down', x, y: 0, button: 'left', in: key }); return { opened: w.opens.slice(n), open: (w.last('ui') as { open: string | null } | undefined)?.open } }
  expect(await press('chip-r1')).toEqual({ opened: ['clawpit-agents'], open: 'r1' })
  // The shared alert image: its left edge is the first alert, its right end the second.
  expect(await press('chips-alert', 0)).toEqual({ opened: ['clawpit-agents'], open: 'a0' })
  // Laid out as the desktop lays the image out: its pixels in cells of about 9.2 px.
  const cols = Math.ceil((((await all(ui)).find(n => n.key === 'chips-alert')!.props.props as { width: number }).width) / 9.2)
  await ui.resize({ columns: cols, rows: 2, in: 'chips-alert' })
  expect(await press('chips-alert', 0)).toEqual({ opened: ['clawpit-agents'], open: 'a0' })
  expect(await press('chips-alert', cols - 1)).toEqual({ opened: ['clawpit-agents'], open: 'a1' })
  // From the cost list, a chip press brings the crew back, so the drawer shows.
  await ui.post({ press: 'costs' }, { in: 'toggle' })
  expect((w.last('ui') as { view?: string }).view).toBe('costs')
  await press('chip-r1')
  expect(w.last('ui')).toMatchObject({ open: 'r1', view: 'crew' })
  // An empty id is not a press.
  const before = w.mine()
  await ui.post({ press: 'open:' }, { in: 'toggle' })
  expect(w.mine()).toBe(before)
  expect(closes).toEqual([])
  await ui.unmount()
})

test('wiring: caught errors are counted in the toggle\'s alt', async ($, on) => {
  const usage: { context: unknown } = { ...USAGE }
  setup(on, { surfaces: ['desktop'], usage })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await start($)
  const ui = await band($)
  // This stand-in engine answers no config list or panes, so boot has caught some already.
  const caught = async () => Number(/\. (\d+) errors? caught, first in /.exec((await image(ui, 'toggle'))?.alt ?? '')?.[1] ?? 0)
  const before = await caught()
  usage.context = null   // unreadable: each measure's usage read throws
  for (let i = 0; i < 3; i++) await $.session.measure({ changed: ['context'] } as never)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  expect(await caught()).toBe(before + 3)
  await ui.unmount()
})

type StatsW = { context: { turnsLeft: number | null } | null; turn: unknown; tests: unknown; session: Record<string, unknown> }
const DONE = (turnId: string, o: Record<string, unknown> = {}) => ({ reason: 'answer', answer: '', durationMs: 2_000, isAborted: false, turnId, ...o })
const TOKENS = { model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 1 }
const FRESH = { lastTurnUsd: null, turns: 0, tokens: 0, agentMs: 0 }

test('wiring: a /clear or a /resume starts the readings over; a compaction, a start-up and a branch keep them', async ($, on) => {
  const usage = { ...USAGE, cost: { usd: 1 } }
  const w = setup(on, { usage, surfaces: ['desktop'] })
  on('classic.SessionStart', () => ({}))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '12 pass\n0 fail', stderr: '', interrupted: false } }) as never)
  const stats = () => w.last('stats') as StatsW
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  usage.cost.usd = 3
  await $.turn.complete(DONE('m', { usage: TOKENS }) as never)
  expect(stats().session).toEqual({ costUsd: 3, lastTurnUsd: 2, turns: 1, tokens: 121, agentMs: 2_000, turnCosts: [2] })
  expect(stats().tests).not.toBeNull()
  // Kept: none of these runs a reset or a boot, so clawpit writes no atom.
  const writes = w.mine()
  const kept = await $.classic.SessionStart({ source: 'compact' })
  await $.classic.SessionStart({ source: 'startup' })
  await $.classic.SessionStart({ source: 'fork' })
  expect(w.mine()).toBe(writes)
  // A /clear: the engine's total starts over, and so do clawpit's readings.
  usage.cost.usd = 0
  expect(await $.classic.SessionStart({ source: 'clear' })).toEqual(kept)
  expect(stats().session).toEqual({ costUsd: 0, ...FRESH })
  expect(stats().turn).toBeNull()
  expect(stats().tests).toBeNull()
  expect(w.last('takeover')).toBe(true)
  // The tests reading's minute tick and the idle wake are gone: nothing is written while idle.
  const idle = w.mine()
  await w.clock.advance(600_000)
  expect(w.mine()).toBe(idle)
  // A /resume: the cost is whatever the engine reads for the session bound now.
  await $.turn.start({ text: 'go', turnId: 'n' } as never)
  await $.turn.complete(DONE('n') as never)
  expect(stats().session.turns).toBe(1)
  usage.cost.usd = 7
  await $.classic.SessionStart({ source: 'resume' })
  expect(stats().session).toEqual({ costUsd: 7, ...FRESH })
})

test('wiring: the context history starts over on a /clear, not on a compaction', async ($, on) => {
  const breakdown = { percentage: 30, totalTokens: 60_000, rawMaxTokens: 200_000, isAutoCompactEnabled: false, categories: [] }
  const context = { window: 200_000, percent: 30, tokens: 60_000, breakdown }
  const w = setup(on, { usage: { ...USAGE, context } })
  on('classic.SessionStart', () => ({}))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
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

test('wiring: after a /clear the setup command is registered again and still answers, and no error is caught', async ($, on) => {
  setup(on, { surfaces: ['desktop'] })
  on('classic.SessionStart', () => ({}))
  on('config.list', () => ({ value: [] }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  on('store.delete', () => ({ value: undefined }))
  const registered: string[] = []
  on('command.register', (_$, e) => { registered.push(e.name); return { value: { command: e.name } } })
  await start($)
  const ui = await band($)
  const caught = async () => Number(/\. (\d+) errors? caught, first in /.exec((await image(ui, 'toggle'))?.alt ?? '')?.[1] ?? 0)
  expect(await caught()).toBe(0)
  expect(registered).toEqual(['clawpit-setup'])
  await $.classic.SessionStart({ source: 'clear' })
  expect(registered).toEqual(['clawpit-setup', 'clawpit-setup'])
  expect((await $.command.run({ command: 'clawpit-setup', args: '' })).text).toBe('Saved 0 settings.')
  await ui.redraw({ ...BAND } as never)
  expect(await caught()).toBe(0)
  await ui.unmount()
})

test('wiring: a session swap runs what is beneath first, while the old readings stand, and hands on its answer as it is', async ($, on) => {
  const usage = { ...USAGE, cost: { usd: 1 } }
  const w = setup(on, { usage, surfaces: ['desktop'] })
  const seen: [string, unknown][] = []
  on('classic.SessionStart', (_$, e) => { seen.push([e.source, (w.last('stats') as StatsW).session.turns]); return { additionalContext: [`beneath ${e.source}`] } })
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm' } as never)
  await $.turn.complete(DONE('m') as never)
  for (const source of ['compact', 'clear', 'resume'] as const) expect(await $.classic.SessionStart({ source })).toEqual({ additionalContext: [`beneath ${source}`] })
  expect(seen).toEqual([['compact', 1], ['clear', 1], ['resume', 0]])
})
