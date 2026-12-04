import { test, expect } from 'claude-code/testing'
import type { SavvyRun } from '../types'
import { readingsFor, readingsOf } from '../hooks/readings'
import { emptyTurn, onComplete } from '../hooks/track/turn'

const run = (id: string) => ({ id }) as SavvyRun
const LINE = { kind: 'step' as const, text: 'step 1 of 3', at: 5 }
const turn = onComplete(emptyTurn(), { isMain: true, durationMs: 1000, tokens: 50 }, 10, 0.5)

test('readings: what is written keeps the step logs of listed runs only', () => {
  const r = readingsFor('s1', 7, turn, { passed: 3, failed: 0, at: 9 }, [100, 200], { w1: [LINE], gone: [LINE] }, [run('w1'), run('w2')])
  expect(r).toEqual({ v: 1, session: 's1', turns: 7, turn, tests: { passed: 3, failed: 0, at: 9 }, ctxHistory: [100, 200], logs: { w1: [LINE] } })
})

test('readings: a written value reads back whole, through JSON as the engine keeps it', () => {
  const r = readingsFor('s1', 7, turn, null, [], { w1: [LINE] }, [run('w1')])
  expect(readingsOf(JSON.parse(JSON.stringify(r)))).toEqual(r)
})

test('readings: a value of another shape is not taken', () => {
  const ok = readingsFor('s1', 7, turn, null, [1], {}, [])
  for (const bad of [null, undefined, 0, 'x', [], {}, { ...ok, v: 2 }, { ...ok, turn: null }, { ...ok, turn: { ...turn, session: { ...turn.session, turns: '1' } } },
    { ...ok, tests: { passed: 1 } }, { ...ok, ctxHistory: [1, 'x'] }, { ...ok, ctxHistory: null }, { ...ok, logs: { w1: 'x' } }, { ...ok, logs: [] }])
    expect(readingsOf(bad)).toBeNull()
})
