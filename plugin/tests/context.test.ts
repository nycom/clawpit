import { test, expect } from 'claude-code/testing'
import { afterCompaction, contextOf, contextText, pushTurn } from '../hooks/track/context'
import { textWidth } from '../hooks/text'

const bd = (over: object) => ({ percentage: 58, totalTokens: 580_000, rawMaxTokens: 1_000_000, autoCompactThreshold: 970_000, isAutoCompactEnabled: true, categories: [{ name: 'Messages', tokens: 340_000, kind: 'used' }], ...over })
test('context: the real token count over the breakdown window, with auto-compact percent and msgs share', () =>
  expect(contextOf({ percent: 44, tokens: 602_500, breakdown: bd({}) }, [])).toEqual({ pct: 60.25, msgsPct: 34, turnsLeft: null, autoPct: 97, alarm: false }))
test('context: right after a compaction, with no real count yet, the breakdown estimate stands in', () =>
  expect(contextOf({ breakdown: bd({ percentage: 12 }) }, [])!.pct).toBe(12))
test('context: a real count past the window reads 100', () =>
  expect(contextOf({ tokens: 1_200_000, breakdown: bd({}) }, [])!.pct).toBe(100))
test('context: turns left counts down from the real count', () =>
  expect(contextOf({ tokens: 700_000, breakdown: bd({}) }, [400_000, 450_000, 520_000, 580_000])!.turnsLeft).toBe(4))   // (970k-700k)/60k = 4.5
test('context: without a breakdown the context percent is used', () =>
  expect(contextOf({ percent: 44 }, [])).toEqual({ pct: 44, msgsPct: null, turnsLeft: null, autoPct: null, alarm: false }))
test('context: turns left is the room over the median growth', () =>
  expect(contextOf({ breakdown: bd({}) }, [400_000, 450_000, 520_000, 580_000])!.turnsLeft).toBe(6))   // deltas 50k,70k,60k -> median 60k; (970k-580k)/60k = 6.5
test('context: alarm at ninety, or seven under the threshold when that is lower', () => {
  expect(contextOf({ breakdown: bd({ percentage: 90 }) }, [])!.alarm).toBe(true)
  expect(contextOf({ breakdown: bd({ percentage: 84, autoCompactThreshold: 900_000 }) }, [])!.alarm).toBe(true)   // autoPct 90 -> alarm at 83
})
test('context: the estimate wins when it is higher: the real count leaves out what came after the last request', () =>
  expect(Math.abs(contextOf({ tokens: 560_000, breakdown: bd({}) }, [])!.pct - 58)).toBeLessThan(1e-9))
test('context: a compaction sets the reading from its own size after, with no real count and no msgs share', () => {
  const c = afterCompaction({ percent: 92, tokens: 920_000, window: 1_000_000, breakdown: bd({}) }, 18_000)
  expect(c.tokens).toBeUndefined(); expect(c.percent).toBe(2)
  expect(contextOf(c, [])).toMatchObject({ msgsPct: null, alarm: false }); expect(Math.abs(contextOf(c, [])!.pct - 1.8)).toBeLessThan(1e-9)
  expect(contextOf(afterCompaction({ percent: 92, tokens: 184_000, window: 200_000 }, 18_000), [])!.pct).toBe(9)
})
test('context: the alarm goes by the shown, rounded value', () =>
  expect(contextOf({ tokens: 896_000, breakdown: bd({ isAutoCompactEnabled: false }) }, [])!.alarm).toBe(true))   // 89.6 shows as 90%
test('context: auto-compact off gives autoPct null', () => expect(contextOf({ breakdown: bd({ isAutoCompactEnabled: false, autoCompactThreshold: undefined }) }, [])!.autoPct).toBeNull())
test('context: absent percent and no breakdown gives pct null', () => expect(contextOf({}, [])).toBeNull())
test('context: a drop clears the history', () => expect(pushTurn([400_000, 450_000], 120_000)).toEqual([120_000]))
test('context: the history keeps the last ten turns', () =>
  expect(pushTurn(Array.from({ length: 10 }, (_, i) => i), 10)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1)))
test('context: the so-what line', () => {
  expect(contextText(null, 0)).toBe('no reading yet')
  expect(contextText({ pct: 58, msgsPct: 34, turnsLeft: null, autoPct: 97, alarm: false }, 2)).toBe('learning your pace')
  expect(contextText({ pct: 58, msgsPct: 34, turnsLeft: 7, autoPct: 97, alarm: false }, 44)).toBe('~7 left · 34% msgs')
  expect(contextText({ pct: 58, msgsPct: null, turnsLeft: 7, autoPct: 97, alarm: false }, 44)).toBe('~7 left')
  expect(contextText({ pct: 92, msgsPct: 34, turnsLeft: 1, autoPct: 97, alarm: true }, 44)).toBe('auto-compacts at 97%')
  expect(contextText({ pct: 92, msgsPct: null, turnsLeft: null, autoPct: null, alarm: true }, 44)).toBe('context nearly full')
})
test('context: at or past the auto-compact percent the alarm names no percent under the value', () => {
  expect(contextText({ pct: 97.4, msgsPct: 34, turnsLeft: 0, autoPct: 97, alarm: true }, 44)).toBe('compacts next turn')   // reads 97%
  expect(contextText({ pct: 98, msgsPct: 34, turnsLeft: 0, autoPct: 97, alarm: true }, 44)).toBe('compacts next turn')
  expect(contextText({ pct: 96.4, msgsPct: 34, turnsLeft: 0, autoPct: 97, alarm: true }, 44)).toBe('auto-compacts at 97%')   // reads 96%
  // No wider than the clause it replaces, so it never drops where that one fit.
  expect(textWidth('compacts next turn', 11)).toBeLessThanOrEqual(textWidth('auto-compacts at 97%', 11))
})
// The drawn clause is short ("~7 left", no wider than the old "~7 turns"); the alt says it whole (2026-12-14).
test('context: the turns clause is short on the panel and whole in the alt', () => {
  const c = { pct: 58, msgsPct: 34, turnsLeft: 7, autoPct: 97, alarm: false }
  expect(contextText(c, 44, true)).toBe('about 7 turns left · 34% msgs')
  expect(contextText({ ...c, msgsPct: null }, 44, true)).toBe('about 7 turns left')
  expect(textWidth('~7 left', 11)).toBeLessThanOrEqual(textWidth('~7 turns', 11))
  expect(contextText({ ...c, pct: 92, alarm: true }, 44, true)).toBe('auto-compacts at 97%')
})
test('context: past three turns with no estimate, only the msgs share, or nothing', () => {
  expect(contextText({ pct: 58, msgsPct: 34, turnsLeft: null, autoPct: 97, alarm: false }, 3)).toBe('34% msgs')
  expect(contextText({ pct: 58, msgsPct: null, turnsLeft: null, autoPct: 97, alarm: false }, 44)).toBe('')
  expect(contextText({ pct: 58, msgsPct: 34, turnsLeft: 7, autoPct: 97, alarm: false }, 2)).toBe('learning your pace')
})
// Since Claude Code 2.1.334 most 1M models get an automatic window of about 400k that compacts at about 367k. This assumes
// the breakdown reports the 400k window as rawMaxTokens; no real 2.1.334+ breakdown is captured yet.
test('context: a 400k window that compacts at 367k alarms at 86% and counts turns down to 367k', () => {
  const b = bd({ percentage: 86, totalTokens: 344_000, rawMaxTokens: 400_000, autoCompactThreshold: 367_000, categories: [] })
  const c = contextOf({ percent: 34, breakdown: b }, [290_000, 310_000, 330_000, 344_000])!   // deltas 20k, 20k, 14k -> median 20k; (367k-344k)/20k = 1.15
  expect(c).toEqual({ pct: 86, msgsPct: null, turnsLeft: 1, autoPct: 92, alarm: true })
  expect(contextText(c, 44)).toBe('auto-compacts at 92%')
  expect(contextOf({ breakdown: { ...b, percentage: 84 } }, [])!.alarm).toBe(false)   // the alarm starts at 85, seven under 92
})
