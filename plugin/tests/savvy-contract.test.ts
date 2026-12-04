import { test, expect } from 'claude-code/testing'
import type { SavvyRun } from '../types'
import { SAVVY_CONTRACT, contractReader } from '../hooks/contract'
import { backgroundOf, crewOf, needOf } from '../hooks/model'
import { STAGES } from '../hooks/track/eta'
import { CAPTURED as captured } from './fixtures/savvy-captured'

// fixtures/savvy-captured.ts: the last value savvy-progress 1.6.0 (tag savvy-progress-v1.6.0) wrote to each of its atoms,
// taken from its state.set calls in a scripted run in its own test harness, with sessionNeed 'both': a plan of three
// tasks; an Explore agent whose "merge" ticks the first task, ended and held; an agent with step progress; an agent with
// a failed step and a question; a background shell and a cron; an AskUserQuestion still open. Capture it again from the
// savvy build a new contract number comes with, and keep the checks below to what clawpit reads.

type Kind = 'string' | 'number' | 'boolean' | 'strings'
const is = (v: unknown, k: Kind) => k === 'strings' ? Array.isArray(v) && v.every(x => typeof x === 'string') : typeof v === k
// Every field clawpit reads, by atom: [field, type, required]. An optional field savvy writes only sometimes must still
// appear somewhere in the capture, so a rename shows here and not as a quietly wrong panel.
const RUN: [string, Kind, boolean][] = [
  ['id', 'string', true], ['agentId', 'string', true], ['type', 'string', true], ['description', 'string', true], ['model', 'string', true],
  ['status', 'string', true], ['startedAt', 'number', true], ['contextTokens', 'number', true], ['contextMax', 'number', true], ['costUsd', 'number', true],
  ['endedAt', 'number', false], ['stepDone', 'number', false], ['stepTotal', 'number', false], ['stepNote', 'string', false],
  ['failedAttempts', 'number', false], ['blocked', 'string', false], ['heldDone', 'boolean', false], ['failNote', 'string', false], ['failLine', 'string', false],
]
const FLOW: [string, Kind, boolean][] = [['title', 'string', true], ['total', 'number', true], ['done', 'number', true], ['phase', 'string', true],
  ['isFinished', 'boolean', true], ['doneTitles', 'strings', false]]
const NEED: [string, Kind, boolean][] = [['text', 'string', true], ['since', 'number', true]]
const BG: [string, Kind, boolean][] = [['id', 'string', true], ['kind', 'string', true], ['text', 'string', true], ['status', 'string', true],
  ['startedAt', 'number', true], ['schedule', 'string', false]]

// What is wrong with a capture, one line per problem; empty when every read field is there with its type.
const problems = (c: Record<string, unknown>): string[] => {
  const out: string[] = []
  const check = (atom: string, list: unknown[], fields: [string, Kind, boolean][]) => {
    if (!list.length) out.push(`${atom}: empty`)
    for (const [f, k, required] of fields) {
      const seen = list.filter(o => o && typeof o === 'object' && f in o)
      if (required && seen.length < list.length) out.push(`${atom}.${f}: missing`)
      if (!seen.length) out.push(`${atom}.${f}: never written`)
      if (seen.some(o => !is((o as Record<string, unknown>)[f], k))) out.push(`${atom}.${f}: not a ${k}`)
    }
  }
  check('agents', Array.isArray(c.agents) ? c.agents : [], RUN)
  check('flow', c.flow ? [c.flow] : [], FLOW)
  check('flow.tasks', Array.isArray((c.flow as { tasks?: unknown })?.tasks) ? (c.flow as { tasks: unknown[] }).tasks : [], [['title', 'string', true]])
  check('need', c.need ? [c.need] : [], NEED)
  check('background', Array.isArray(c.background) ? c.background : [], BG)
  if (!is(c.stages, 'strings') || !(c.stages as string[]).length) out.push('stages: not a list of strings')
  if (!is(c.contract, 'number')) out.push('contract: not a number')
  return out
}

const runs = captured.agents as SavvyRun[]
const crew = () => crewOf({
  flow: captured.flow as never, runs, parents: {}, activity: {}, logs: {}, etaOf: () => ({ kind: 'none' }), usuallyOf: () => null,
  now: captured.now, need: captured.need as never, background: backgroundOf(captured.background),
})

test('savvy contract: the 1.6.0 capture has every field clawpit reads, with its type', () => {
  expect(problems(captured)).toEqual([])
})

test('savvy contract: a capture without a field clawpit reads fails the check', () => {
  const copy = JSON.parse(JSON.stringify(captured)) as typeof captured
  for (const r of copy.agents) delete (r as Partial<SavvyRun>).stepDone
  delete (copy.flow as { doneTitles?: unknown }).doneTitles
  expect(problems(copy)).toEqual(['agents.stepDone: never written', 'flow.doneTitles: never written'])
  copy.agents[0]!.costUsd = '0' as never
  expect(problems(copy)).toContain('agents.costUsd: not a number')
})

test('savvy contract: the capture is the contract this clawpit knows, and its stage words are the fallback list', () => {
  expect(contractReader(() => { throw new Error('logged') })(captured.contract)).toBe(SAVVY_CONTRACT)
  expect(captured.stages.map(s => s.split('=')[0])).toEqual([...STAGES])
})

test('savvy contract: the capture reads through crewOf as the run went', () => {
  const c = crew()
  const by = Object.fromEntries([...c.agents, ...c.ended].map(a => [a.id, a]))
  expect(by.w3).toMatchObject({ state: 'need', question: 'Which database should the tests use?', reason: 'Postgres is down',
    errorLine: 'connect ECONNREFUSED 127.0.0.1:5432', tries: 1, stepDone: 1, stepTotal: 3 })
  expect(by.w2).toMatchObject({ state: 'running', stepDone: 2, stepTotal: 4, role: 'implement', model: 'claude-opus-5-5' })
  expect(by.w1).toMatchObject({ state: 'ended', prop: 'done', role: 'explore', endedAt: runs[0]!.endedAt })
  expect(c.counts).toEqual({ need: 1, failed: 0, running: 1, done: 1 })
  expect(c.plan).toMatchObject({ title: 'Ship the cache fix', phase: 'close', done: 1, total: 3 })
  expect(c.plan!.tasks.map(t => [t.name, t.state])).toEqual([['Read the cache code', 'done'], ['Fix the eviction bug', 'live'], ['Run the tests', 'need']])
  expect(c.sessionNeed).toEqual(needOf(captured.need as never))
  expect(c.sessionNeed).toEqual({ question: 'Which database?', since: captured.need.since })
})

test('savvy contract: the capture reads through backgroundOf as the run went', () => {
  expect(backgroundOf(captured.background).map(r => [r.id, r.kind, r.state, r.title, r.schedule])).toEqual([
    ['b1', 'shell', 'running', 'npm run dev -- --port 5173', undefined],
    ['c1', 'cron', 'scheduled', 'check the deploy', 'every 5 minutes'],
  ])
  expect(crew().background).toMatchObject({ running: 1, waiting: 1, failed: 0, lead: 'shell' })
})
