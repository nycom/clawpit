import { test, expect } from 'claude-code/testing'
import { emptyTurn, isArmed, onComplete, onCost, onLines, onStart, tokensOf } from '../hooks/track/turn'

// The harness has no toBeCloseTo, so closeness is checked against the same tolerance by hand.
const near = (a: number | null | undefined, b: number) => expect(Math.abs((a ?? NaN) - b)).toBeLessThan(1e-5)

test('turn: a main turn tracks lines and the cost delta', () => {
  let s = onStart(emptyTurn(), 1000, 10); s = onLines(s, { added: 38, removed: 6 }); s = onCost(s, 10.42)
  expect(s.turn).toEqual({ startedAt: 1000, added: 38, removed: 6, costUsd: expect.any(Number) }); near(s.turn!.costUsd, 0.42); expect(s.idleSince).toBeNull()
})
test('turn: completing a main turn records the last cost and starts idle', () => {
  const s = onComplete(onStart(emptyTurn(), 1000, 10), { isMain: true, durationMs: 5000, tokens: 900 }, 6000, 12.46)
  expect(s.turn).toBeNull(); near(s.session.lastTurnUsd, 2.46); expect(s.session.turns).toBe(1)
  expect(s.session.agentMs).toBe(5000); expect(s.session.tokens).toBe(900); expect(s.idleSince).toBe(6000)
})
test('turn: an agent turn adds tokens only', () => {
  const idle = onComplete(onStart(emptyTurn(), 0, 0), { isMain: true, durationMs: 1, tokens: 0 }, 1000, 0)
  const s = onComplete(idle, { isMain: false, durationMs: 4000, tokens: 700 }, 9000, 3)
  expect(s.session).toEqual({ ...idle.session, tokens: 700 }); expect(s.idleSince).toBe(1000)
  expect(onComplete(emptyTurn(), { isMain: false, durationMs: 4000, tokens: 50 }, 9000, null).session.turns).toBe(0)
})
test('turn: no ledger gives null costs, never NaN', () => expect(onCost(onStart(emptyTurn(), 0, null), null).turn!.costUsd).toBeNull())
test('turn: armed while busy, for ten minutes of idle, then not', () => {
  const idle = onComplete(onStart(emptyTurn(), 0, 0), { isMain: true, durationMs: 1, tokens: 0 }, 1000, 0)
  expect(isArmed(onStart(emptyTurn(), 0, 0), 5)).toBe(true); expect(isArmed(idle, 1000 + 599_999)).toBe(true); expect(isArmed(idle, 1000 + 600_000)).toBe(false)
})
test('turn: turnCosts keeps the last 20 main turns, newest last; an agent turn adds none, a turn with no reading adds a null', () => {
  let s = emptyTurn(), usd = 0
  for (let i = 1; i <= 25; i++) { s = onStart(s, i * 10, usd); usd += i / 100; s = onComplete(s, { isMain: true, durationMs: 1, tokens: 0 }, i * 10 + 5, usd) }
  expect(s.session.turnCosts!.length).toBe(20); near(s.session.turnCosts![0], 0.06); near(s.session.turnCosts!.at(-1)!, 0.25)
  expect(onComplete(s, { isMain: false, durationMs: 1, tokens: 1 }, 999, usd + 1).session.turnCosts).toEqual(s.session.turnCosts)
  expect(onComplete(onStart(emptyTurn(), 0, null), { isMain: true, durationMs: 1, tokens: 0 }, 5, null).session.turnCosts).toEqual([null])
})
test('turn: a main turn with no cost reading keeps its place in turnCosts', () => {
  const main = { isMain: true, durationMs: 1, tokens: 0 }
  let s = onComplete(onStart(emptyTurn(), 0, 1), main, 5, 1.5)
  s = onComplete(onStart(s, 10, null), main, 15, null)
  s = onComplete(onStart(s, 20, 2), main, 25, 2.25)
  const c = s.session.turnCosts!
  expect(c.length).toBe(3); near(c[0], 0.5); expect(c[1]).toBeNull(); near(c[2], 0.25)
  expect(s.session.turns).toBe(3); expect(s.session.lastTurnUsd).not.toBeNull()
})
test('turn: turnCosts stays capped at 20 when turns have no reading', () => {
  let s = emptyTurn()
  for (let i = 0; i < 21; i++) s = onComplete(onStart(s, i * 10, null), { isMain: true, durationMs: 1, tokens: 0 }, i * 10 + 5, null)
  expect(s.session.turnCosts!.length).toBe(20); expect(s.session.turnCosts!.every(c => c === null)).toBe(true); expect(s.session.turns).toBe(21)
})

test('turn: a turn\'s tokens are input, output and cache writes; cache reads and a missing usage add nothing', () => {
  expect(tokensOf({ input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5_000, cache_creation_input_tokens: 1 })).toBe(121)
  expect(tokensOf(undefined)).toBe(0)
  expect(tokensOf({ input_tokens: 1 } as never)).toBe(1)
})
