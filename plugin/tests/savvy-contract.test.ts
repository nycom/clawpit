import { test, expect } from 'claude-code/testing'
import type { SavvyBackground, SavvyFlow, SavvyNeed, SavvyRun } from '../types'
import { SAVVY_CONTRACT, contractReader } from '../hooks/contract'
import { backgroundOf, crewOf, needOf } from '../hooks/model'
import { STAGES } from '../hooks/track/eta'
import { CAPTURED as captured } from './fixtures/savvy-captured'

// fixtures/savvy-captured.ts: the last value savvy-progress 1.6.0 (tag savvy-progress-v1.6.0) wrote to each of its atoms
// (`now` and `panel` too, which clawpit does not read), taken from its state.set calls in a scripted run in its own test
// harness (fixtures/savvy-capture-run.txt), with sessionNeed 'both': a plan of three tasks; an Explore agent whose "merge"
// ticks the first task, ended and held; an agent with step progress, a request and an effort; an agent with a failed step
// and a question; a running shell, a failed one, a wakeup and a cron; an AskUserQuestion still open. Capture it again from
// the savvy build a new contract number comes with, and keep the checks below to what clawpit reads.

type Kind = 'string' | 'number' | 'boolean' | 'strings'
const is = (v: unknown, k: Kind) => k === 'strings' ? Array.isArray(v) && v.every(x => typeof x === 'string') : typeof v === k
// Every field clawpit reads, by atom: type and whether savvy always writes it. Keyed by clawpit's own types, so a field
// added to them must be added here (or the type check fails). An optional field savvy writes only sometimes must still
// appear somewhere in the capture, so a rename shows here and not as a quietly wrong panel.
type Fields<T> = Record<keyof T, [Kind, boolean]>
const RUN: Fields<SavvyRun> = {
  id: ['string', true], agentId: ['string', true], type: ['string', true], description: ['string', true], model: ['string', true], effort: ['string', false],
  status: ['string', true], startedAt: ['number', true], endedAt: ['number', false], contextTokens: ['number', true], contextMax: ['number', true],
  costUsd: ['number', true], stepDone: ['number', false], stepTotal: ['number', false], stepNote: ['string', false], failedAttempts: ['number', false],
  blocked: ['string', false], heldDone: ['boolean', false], failNote: ['string', false], failLine: ['string', false],
}
const FLOW: Fields<Omit<SavvyFlow, 'tasks'>> = { title: ['string', true], total: ['number', true], done: ['number', true], phase: ['string', true],
  isFinished: ['boolean', true], doneTitles: ['strings', false] }
const NEED: Fields<SavvyNeed> = { text: ['string', true], since: ['number', true] }
const BG: Fields<SavvyBackground> = { id: ['string', true], kind: ['string', true], text: ['string', true], status: ['string', true],
  startedAt: ['number', true], endedAt: ['number', false], schedule: ['string', false], nextAt: ['number', false] }

// What is wrong with a capture, one line per problem; empty when every read field is there with its type.
const problems = (c: Record<string, unknown>): string[] => {
  const out: string[] = []
  const check = (atom: string, list: unknown[], fields: Record<string, [Kind, boolean]>) => {
    if (!list.length) out.push(`${atom}: empty`)
    for (const [f, [k, required]] of Object.entries(fields)) {
      const seen = list.filter(o => o && typeof o === 'object' && f in o)
      if (required && seen.length < list.length) out.push(`${atom}.${f}: missing`)
      if (!seen.length) out.push(`${atom}.${f}: never written`)
      if (seen.some(o => !is((o as Record<string, unknown>)[f], k))) out.push(`${atom}.${f}: not a ${k}`)
    }
  }
  check('agents', Array.isArray(c.agents) ? c.agents : [], RUN)
  check('flow', c.flow ? [c.flow] : [], FLOW)
  check('flow.tasks', Array.isArray((c.flow as { tasks?: unknown })?.tasks) ? (c.flow as { tasks: unknown[] }).tasks : [], { title: ['string', true] })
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
  expect(by.w2).toMatchObject({ state: 'running', stepDone: 2, stepTotal: 4, role: 'implement', model: 'claude-opus-5-5', effort: 'high', costUsd: runs[1]!.costUsd })
  expect(by.w2!.costUsd).toBeGreaterThan(0)
  expect(by.w1).toMatchObject({ state: 'ended', prop: 'done', role: 'explore', endedAt: runs[0]!.endedAt })
  expect(c.counts).toEqual({ need: 1, failed: 0, running: 1, done: 1 })
  expect(c.plan).toMatchObject({ title: 'Ship the cache fix', phase: 'close', done: 1, total: 3 })
  expect(c.plan!.tasks.map(t => [t.name, t.state])).toEqual([['Read the cache code', 'done'], ['Fix the eviction bug', 'live'], ['Run the tests', 'need']])
  expect(c.sessionNeed).toEqual(needOf(captured.need as never))
  expect(c.sessionNeed).toEqual({ question: 'Which database?', since: captured.need.since })
})

test('savvy contract: the capture reads through backgroundOf as the run went', () => {
  const bg = captured.background
  expect(backgroundOf(bg).map(r => [r.id, r.kind, r.state, r.title, r.schedule, r.nextAt, r.endedAt])).toEqual([
    ['b2', 'shell', 'failed', 'npm test -- --watch', undefined, undefined, bg[1]!.endedAt],
    ['b1', 'shell', 'running', 'npm run dev -- --port 5173', undefined, undefined, undefined],
    ['wake:check CI', 'wakeup', 'scheduled', 'check CI again', undefined, bg[2]!.nextAt, undefined],
    ['c1', 'cron', 'scheduled', 'check the deploy', 'every 5 minutes', undefined, undefined],
  ])
  expect(crew().background).toEqual({ running: 1, waiting: 2, failed: 1, next: { kind: 'wakeup', nextAt: bg[2]!.nextAt }, lead: 'wakeup' })
})
