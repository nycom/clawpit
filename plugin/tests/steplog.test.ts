import { test, expect } from 'claude-code/testing'
import type { SavvyRun } from '../types'
import { diff, toolLine } from '../hooks/track/steplog'

test('steplog: a new note, a failed try, a question and a failure each add one line', () => {
  const a = { id: 'r1', status: 'running', stepDone: 1, stepTotal: 4 } as SavvyRun
  let logs = diff({}, [a], [{ ...a, stepNote: 'Seeded the fixture data.' }], {}, 10)
  expect(logs.r1[0]).toEqual({ kind: 'step', text: 'Seeded the fixture data.', at: 10 })
  logs = diff(logs, [a], [{ ...a, failedAttempts: 1, failNote: 'connection refused' }], {}, 20)
  expect(logs.r1[0].text).toBe('Try 1 failed: connection refused')
  logs = diff(logs, [a], [{ ...a, blocked: 'Postgres or SQLite?' }], {}, 30); expect(logs.r1[0].text).toBe('Asked: Postgres or SQLite?')
  logs = diff(logs, [{ ...a, stepDone: 2 }], [{ ...a, stepDone: 2, status: 'failed', failNote: 'run the login flow test' }], {}, 40)
  expect(logs.r1[0]).toEqual({ kind: 'fail', text: 'Failed at step 3 of 4: run the login flow test', at: 40 })
  expect(logs.r1.length).toBe(4)
})
test('steplog: a failure with no steps drops the "at step" part', () => {
  const a = { id: 'r1', status: 'running' } as SavvyRun
  expect(diff({}, [a], [{ ...a, status: 'failed', stepNote: 'boom' }], {}, 1).r1[0].text).toBe('Failed: boom')
})
test('steplog: a failed helper is logged on its parent', () => {
  const p = { id: 'r1', status: 'running' } as SavvyRun
  const k = { id: 'k2', status: 'running', description: 'map the cache keys', startedAt: 1000 } as SavvyRun
  const logs = diff({}, [p, k], [p, { ...k, status: 'failed', endedAt: 49_000, failNote: 'no "cacheKey" in src/' }], { k2: 'r1' }, 50)
  expect(logs.r1[0]).toEqual({ kind: 'helper', text: 'Helper "map the cache keys" failed after 0:48: no "cacheKey" in src/', at: 50 })
})
test('steplog: thirty lines at most, a vanished run drops its log', () => {
  const a = { id: 'r1', status: 'running' } as SavvyRun
  let logs = {}
  for (let i = 0; i < 40; i++) logs = diff(logs, [{ ...a, stepNote: `n${i - 1}` }], [{ ...a, stepNote: `n${i}` }], {}, i)
  expect((logs as Record<string, unknown[]>).r1.length).toBe(30)
  expect(diff(logs, [a], [], {}, 99).r1).toBeUndefined()
})
test('steplog: failNote wins over stepNote when both are set', () => {
  const a = { id: 'r1', status: 'running' } as SavvyRun
  const logs = diff({}, [a], [{ ...a, status: 'failed', failNote: 'real cause', stepNote: 'last step' }], {}, 1)
  expect(logs.r1[0].text).toBe('Failed: real cause')
})
test('steplog: a failure with no notes has no dangling colon', () => {
  const a = { id: 'r1', status: 'running', startedAt: 0 } as SavvyRun
  const logs = diff({}, [a], [{ ...a, status: 'failed', failedAttempts: 1 }], {}, 1)
  expect(logs.r1.map(l => l.text)).toEqual(['Failed', 'Try 1 failed'])
  const h = diff({}, [a, { ...a, id: 'k' }], [a, { ...a, id: 'k', status: 'failed', description: 'x', endedAt: 48_000 }], { k: 'r1' }, 1)
  expect(h.r1[0].text).toBe('Helper "x" failed after 0:48')
})

const read = (target: string, at: number) => ({ kind: 'read' as const, verb: 'Reading', target, at })
test('steplog: a listed run\'s tool use goes on top of its log; a repeat of the newest line does not', () => {
  const step = { kind: 'step' as const, text: 'Seeded the fixture data.', at: 1 }
  let logs = toolLine({ r1: [step] }, 'r1', read('hooks/x.ts', 5))
  expect(logs.r1).toEqual([{ kind: 'tool', text: 'Reading hooks/x.ts', at: 5 }, step])
  expect(toolLine(logs, 'r1', read('hooks/x.ts', 6))).toBe(logs)
  logs = toolLine(logs, 'r1', { kind: 'run', verb: 'Running', target: 'npm test', at: 7 })
  logs = toolLine(logs, 'r1', read('hooks/x.ts', 8))
  expect(logs.r1?.map(l => l.text)).toEqual(['Reading hooks/x.ts', 'Running npm test', 'Reading hooks/x.ts', 'Seeded the fixture data.'])
})
test('steplog: no tool line for a run savvy does not list, the main loop, or a tool with no description', () => {
  const logs = { r1: [] }
  expect(toolLine(logs, 'zz', read('a.ts', 1))).toBe(logs)
  expect(toolLine(logs, '', read('a.ts', 1))).toBe(logs)
  expect(toolLine(logs, 'r1', { kind: 'other', verb: 'TodoWrite', target: '', at: 1 })).toBe(logs)
})
test('steplog: forty tool lines leave the newest ten over the step, and diff as it was', () => {
  const a = { id: 'r1', status: 'running', stepNote: 'n' } as SavvyRun
  let logs = diff({}, [], [a], {}, 0)
  for (let i = 0; i < 40; i++) logs = toolLine(logs, 'r1', read(`f${i}.ts`, i))
  expect(logs.r1?.length).toBe(11); expect(logs.r1?.[0]?.text).toBe('Reading f39.ts'); expect(logs.r1?.[10]?.kind).toBe('step')
  // A diff with nothing new adds no line and drops no tool line.
  expect(diff(logs, [a], [a], {}, 50)).toEqual(logs)
})
test('steplog: tool lines keep ten at most and never push out a step, try or question', () => {
  const a = { id: 'r1', status: 'running' } as SavvyRun
  let logs = diff({}, [], [{ ...a, stepNote: 'Seeded the fixture data.' }], {}, 0)
  logs = diff(logs, [a], [{ ...a, failedAttempts: 1, failNote: 'boom' }], {}, 1)
  for (let i = 0; i < 40; i++) logs = toolLine(logs, 'r1', read(`f${i % 2}.ts`, 2 + i))
  expect(logs.r1?.filter(l => l.kind === 'tool').length).toBe(10)
  expect(logs.r1?.slice(-2).map(l => l.text)).toEqual(['Try 1 failed: boom', 'Seeded the fixture data.'])
  // A full log of steps still keeps thirty lines; a tool line is the first to go.
  for (let i = 0; i < 40; i++) logs = diff(logs, [{ ...a, stepNote: `n${i - 1}` }], [{ ...a, stepNote: `n${i}` }], {}, 100 + i)
  expect(logs.r1?.length).toBe(30); expect(logs.r1?.some(l => l.kind === 'tool')).toBe(false)
})
test('steplog: a diff that adds a step keeps the tool lines beneath it', () => {
  const a = { id: 'r1', status: 'running' } as SavvyRun
  let logs = toolLine(diff({}, [], [a], {}, 0), 'r1', read('a.ts', 1))
  logs = diff(logs, [a], [{ ...a, stepNote: 'Wrote the test.' }], {}, 2)
  expect(logs.r1?.map(l => l.kind)).toEqual(['step', 'tool'])
})
