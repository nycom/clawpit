import { test, expect } from 'claude-code/testing'
import type { LoopPlan, SavvyRun } from '../types'
import { crewOf, type CrewInput } from '../hooks/model'
import { ENGINE_MAX, HOST_MAX, paneLayout, type PaneItem } from '../hooks/pane/layout'
import { ETA, NOW, STATES, USUALLY } from './fixtures/states'

const input = (s: keyof typeof STATES, over: Partial<CrewInput> = {}): CrewInput =>
  ({ ...STATES[s], etaOf: (r: SavvyRun) => ETA[r.id] ?? { kind: 'none' as const }, usuallyOf: (r: SavvyRun) => USUALLY[r.id] ?? null, now: NOW, ...over })
const noLoops: LoopPlan = { walkers: [], chipPulse: false, ring: null, mascot: 'still', count: 0 }
const unit = () => ({ host: 1, engine: 1 })
const idOf = (i: PaneItem) => ('agent' in i ? i.agent.id : 'parentId' in i ? i.parentId : '')
const patch = (runs: SavvyRun[], id: string, o: Partial<SavvyRun>) => runs.map(r => (r.id === id ? { ...r, ...o } : r))
const line = (i: PaneItem) => `${i.kind}${i.kind === 'section' ? `:${i.name}` : ''}${idOf(i) ? `:${idOf(i)}` : ''}`

test('paneLayout: the section order and the default-shut Ended', () => {
  const items = paneLayout(crewOf(input('needsYou')), STATES.needsYou.ui, noLoops, unit)
  expect(items.map(line)).toEqual(['head', 'section:need', 'row:e2e', 'section:running', 'row:rev', 'helper:k2', 'helper:k1', 'kids:rev', 'row:pln', 'row:imp', 'section:ended'])
  expect(items.at(-1)).toEqual({ kind: 'section', name: 'ended', count: 1, shut: true })
  expect(items[1]).toEqual({ kind: 'section', name: 'need', count: 1 })
  const open = paneLayout(crewOf(input('needsYou')), { ...STATES.needsYou.ui, shut: [] }, noLoops, unit)
  expect(open.slice(-2).map(line)).toEqual(['section:ended', 'ended:docs']); expect(open.at(-2)).toMatchObject({ shut: false })
})

test('paneLayout: an open ended run\'s drawer follows its ended row, and folds away with Ended', () => {
  const open = paneLayout(crewOf(input('needsYou')), { ...STATES.needsYou.ui, shut: [], open: 'docs' }, noLoops, unit)
  expect(open.slice(-3).map(line)).toEqual(['section:ended', 'ended:docs', 'drawer:docs'])
  const shut = paneLayout(crewOf(input('needsYou')), { ...STATES.needsYou.ui, open: 'docs' }, noLoops, unit)
  expect(shut.some(i => i.kind === 'drawer')).toBe(false)
})

test('paneLayout: an open drawer follows its row; helpers follow unless shut', () => {
  const drawer = paneLayout(crewOf(input('drawerOpen')), STATES.drawerOpen.ui, noLoops, unit).map(line)
  expect(drawer.indexOf('drawer:imp')).toBe(drawer.indexOf('row:imp') + 1)
  const rev = paneLayout(crewOf(input('hydra')), { ...STATES.hydra.ui, open: 'rev' }, noLoops, unit).map(line)
  expect(rev.slice(rev.indexOf('row:rev'), rev.indexOf('kids:rev') + 1)).toEqual(['row:rev', 'drawer:rev', 'helper:k2', 'helper:k1', 'kids:rev'])
  const shut = paneLayout(crewOf(input('helpers')), STATES.helpers.ui, noLoops, unit)
  expect(shut.some(i => i.kind === 'helper')).toBe(false)
  expect(shut.find(i => i.kind === 'kids')).toEqual({ kind: 'kids', parentId: 'rev', count: 2, failed: 0, shut: true, costUsd: expect.any(Number) })
  expect(paneLayout(crewOf(input('failed')), STATES.failed.ui, noLoops, unit).find(i => i.kind === 'kids')).toMatchObject({ count: 2, failed: 1, shut: false })
})

test('paneLayout: only the ring id rings, only walker ids walk', () => {
  const loops = { ...noLoops, walkers: ['imp', 'k1'], ring: 'e2e' }
  const items = paneLayout(crewOf(input('needsYou')), STATES.needsYou.ui, loops, unit)
  const rows = items.flatMap(i => (i.kind === 'row' || i.kind === 'helper' ? [i] : []))
  expect(rows.filter(i => i.walk).map(i => i.agent.id)).toEqual(['k1', 'imp'])
  expect(rows.filter(i => i.kind === 'row' && i.ring).map(i => i.agent.id)).toEqual(['e2e'])
  expect(rows.some(i => i.kind === 'row' && i.open)).toBe(false)
})

test('paneLayout: no agents gives head-less empty', () => expect(paneLayout(crewOf(input('idle')), STATES.idle.ui, noLoops, unit)).toEqual([{ kind: 'empty' }]))

test('paneLayout: 80 agents and an open drawer stay under both bounds', () => {
  const items = paneLayout(crewOf(input('manyAgents')), { ...STATES.manyAgents.ui, open: STATES.manyAgents.runs[0].id }, noLoops, () => ({ host: 4000, engine: 1800 }))
  const sum = items.reduce((a, i) => ({ host: a.host + 4000, engine: a.engine + 1800 }), { host: 0, engine: 0 })
  expect(sum.host).toBeLessThanOrEqual(HOST_MAX); expect(sum.engine).toBeLessThanOrEqual(ENGINE_MAX)
  expect(items.some(i => i.kind === 'more' && i.count > 0)).toBe(true); expect(items.some(i => i.kind === 'drawer')).toBe(true)
  const more = items.find(i => i.kind === 'more')
  expect(items.filter(i => i.kind === 'row').length + (more?.kind === 'more' ? more.count : 0)).toBe(80)
  expect(more).toMatchObject({ section: 'running' }); expect(items.at(-1)).toBe(more)
})

test('paneLayout: a helper of a helper follows it one level deeper; the toggle counts what it folds, needs you only when shut', () => {
  const runs = patch(STATES.hydra.runs.concat({ ...STATES.hydra.runs.find(r => r.id === 'k1')!, id: 'k3', description: 'read the guard', blocked: 'Keep the old key?' }), 'k2', { status: 'failed', heldDone: true, endedAt: NOW })
  const crew = crewOf(input('hydra', { runs, parents: { ...STATES.hydra.parents, k3: 'k1' } }))
  const open = paneLayout(crew, STATES.hydra.ui, noLoops, unit)
  expect(open.map(line).filter(l => l.startsWith('helper') || l.startsWith('kids'))).toEqual(['helper:k2', 'helper:k1', 'helper:k3', 'kids:rev'])
  expect(open.filter(i => i.kind === 'helper').map(i => i.kind === 'helper' && i.depth)).toEqual([1, 1, 2])
  // costUsd: all three helpers, the nested k3 too.
  const all = ['k1', 'k2', 'k3'].reduce((sum, id) => sum + runs.find(r => r.id === id)!.costUsd, 0)
  expect(open.find(i => i.kind === 'kids')).toEqual({ kind: 'kids', parentId: 'rev', count: 3, failed: 1, shut: false, costUsd: all })
  const shut = paneLayout(crew, { ...STATES.hydra.ui, shut: ['ended', 'rev'] }, noLoops, unit)
  expect(shut.find(i => i.kind === 'kids')).toEqual({ kind: 'kids', parentId: 'rev', count: 3, failed: 1, need: 1, shut: true, costUsd: all })
})

test('paneLayout: a session need asked after the waiting agents is never cut, even when they are', () => {
  const runs = STATES.manyAgents.runs.map(r => ({ ...r, blocked: 'Which one?' }))
  const crew = { ...crewOf(input('manyAgents', { runs })), sessionNeed: { question: 'q', since: NOW - 1 } }
  const items = paneLayout(crew, STATES.manyAgents.ui, noLoops, () => ({ host: 4000, engine: 1800 }))
  expect(items.some(i => i.kind === 'more' && i.section === 'need')).toBe(true); expect(items.filter(i => i.kind === 'session').length).toBe(1)
})

test('paneLayout: a pressed "+N more" lays its section out first, so its rows show and the others give way; still past the bounds, it says so', () => {
  // 80 agents: 40 still running, 40 ended; each row costs a fortieth of the bounds, so about 38 fit.
  const runs = STATES.manyAgents.runs.map((r, i) => (i < 40 ? r : { ...r, status: 'done' as const, endedAt: NOW - i }))
  const crew = crewOf(input('manyAgents', { runs })), cost = () => ({ host: HOST_MAX / 40, engine: ENGINE_MAX / 40 })
  const ui = { ...STATES.manyAgents.ui, shut: [] }, more = (items: PaneItem[], section: string) => items.find(i => i.kind === 'more' && i.section === section)
  const plain = paneLayout(crew, ui, noLoops, cost)
  expect(more(plain, 'ended')).toMatchObject({ count: 40 }); expect(more(plain, 'ended')).not.toHaveProperty('all')
  const open = paneLayout(crew, { ...ui, more: ['ended'] }, noLoops, cost)
  expect(open.map(line).indexOf('section:running')).toBeLessThan(open.map(line).indexOf('section:ended'))
  // The ended rows come first in the budget: more of them show than before, and running gives way.
  expect(open.filter(i => i.kind === 'ended').length).toBeGreaterThan(plain.filter(i => i.kind === 'ended').length)
  expect((more(open, 'running') as { count: number }).count).toBeGreaterThan((more(plain, 'running') as { count: number } | undefined)?.count ?? 0)
  // 40 ended rows do not all fit alone: the line stays, marked as already open.
  expect(more(open, 'ended')).toMatchObject({ all: true })
  // A small section, pressed, shows every row.
  const small = crewOf(input('manyAgents', { runs: runs.slice(0, 50) }))
  const all = paneLayout(small, { ...ui, more: ['ended'] }, noLoops, cost)
  expect(all.filter(i => i.kind === 'ended').length).toBe(10); expect(more(all, 'ended')).toBeUndefined()
  // Under the bounds nothing changes with the press.
  const few = crewOf(input('needsYou'))
  expect(paneLayout(few, { ...STATES.needsYou.ui, more: ['running'] }, noLoops, unit)).toEqual(paneLayout(few, STATES.needsYou.ui, noLoops, unit))
})

test('paneLayout: a pressed "+N more" never cuts a needs-you or failed row', () => {
  // 120 agents: one needs you, one failed, 58 running, 60 ended; each row costs a fortieth of the bounds.
  const base = STATES.manyAgents.runs, many = [...base, ...base.map(r => ({ ...r, id: `${r.id}b`, agentId: `${r.agentId}b` }))].slice(0, 120)
  const runs = many.map((r, i) => (i === 0 ? { ...r, blocked: 'Which branch?' } : i === 1 ? { ...r, status: 'failed' as const, heldDone: true, endedAt: NOW - 1 }
    : i >= 60 ? { ...r, status: 'done' as const, endedAt: NOW - i } : r))
  const crew = crewOf(input('manyAgents', { runs })), cost = () => ({ host: HOST_MAX / 40, engine: ENGINE_MAX / 40 })
  const need = crew.agents.find(a => a.state === 'need')!.id, failed = crew.agents.find(a => a.state === 'failed')!.id
  for (const more of [[], ['running'], ['ended'], ['ended', 'running']]) {
    const ids = paneLayout(crew, { ...STATES.manyAgents.ui, shut: [], more }, noLoops, cost).map(idOf)
    expect([ids.includes(need), ids.includes(failed)]).toEqual([true, true])
  }
})
