import { test, expect } from 'claude-code/testing'
import { STAGES, estimate, keysOf, record, stageOf, usually, type History } from '../hooks/track/eta'

test('eta: under three runs at every level gives none', () => expect(estimate({ k: [60_000, 60_000] }, ['k'], 0)).toEqual({ kind: 'none' }))
test('eta: before the median it counts down to the median', () =>
  expect(estimate({ k: [240_000, 360_000, 480_000] }, ['k'], 120_000)).toEqual({ kind: 'left', minutes: 4, slow: false }))
test('eta: past the median it re-estimates to the 80th percentile and is slow', () =>
  expect(estimate({ k: [240_000, 360_000, 480_000] }, ['k'], 400_000)).toEqual({ kind: 'left', minutes: 2, slow: true }))
test('eta: past the 80th percentile it is over', () => expect(estimate({ k: [240_000, 360_000, 480_000] }, ['k'], 500_000)).toEqual({ kind: 'over' }))
test('eta: the finest level with three runs wins, else it falls back', () =>
  expect(estimate({ 'a · m · fix': [1], 'a · m': [60_000, 60_000, 60_000] }, ['a · m · fix', 'a · m', 'a'], 0)).toEqual({ kind: 'left', minutes: 1, slow: false }))
test('eta: record keeps the last twenty at all three levels', () => {
  const keys = keysOf('a', 'm', 'fix the cache')
  expect(keys).toEqual(['a · m · fix', 'a · m', 'a'])
  let h: History = {}
  for (let i = 1; i <= 25; i++) h = record(h, keys, i)
  for (const k of keys) { expect(h[k].length).toBe(20); expect(h[k][0]).toBe(6); expect(h[k][19]).toBe(25) }
})
test('eta: stageOf finds the first stage word', () => { expect(stageOf('cache-tax review c1')).toBe('review'); expect(stageOf('plan the release')).toBe('') })
test('eta: stageOf ignores case, as the role does', () => { expect(stageOf('Implement auth')).toBe('implement'); expect(stageOf('REVIEW the fold')).toBe('review') })
test('eta: keys use the configured words', () => {
  expect(keysOf('a', 'm', 'build the api', ['build', 'ship'])).toEqual(['a · m · build', 'a · m', 'a'])
  expect(keysOf('a', 'm', 'implement the api', ['build'])).toEqual(['a · m · ', 'a · m', 'a'])
})
test('eta: stageOf matches a configured non-ASCII word, and a word with regex characters only as text', () => {
  expect(stageOf('api évaluer c1', ['évaluer'])).toBe('évaluer'); expect(stageOf('api réévaluer c1', ['évaluer'])).toBe('évaluer')
  expect(stageOf('ccc fix', ['c++', '(x', 'fix'])).toBe('fix'); expect(stageOf('fix c++ thing', ['(x', 'c++', 'fix'])).toBe('c++')
})
test('eta: stageOf keeps the whole-word rule where _ is part of a word', () => {
  expect(stageOf('fix_tests')).toBe(''); expect(stageOf('schema review c1')).toBe('review')
})
test('eta: falls back to STAGES when savvy publishes nothing', () => {
  expect(keysOf('a', 'm', 'fix the cache')).toEqual(['a · m · fix', 'a · m', 'a'])
  expect(stageOf('review it', STAGES)).toBe('review')
})
test('eta: usually is the median in whole minutes, or null', () => {
  expect(usually({ k: [60_000, 180_000, 240_000, 300_000] }, ['k'])).toBe(4)
  expect(usually({ k: [60_000] }, ['k'])).toBeNull()
})
test('eta: usually reads only the run\'s own key, never a coarser level that pools other kinds of run', () => {
  // A 20-minute build whose own key has one run, beside a type · model level of quick lookups: no figure, not "1m".
  const keys = ['a · m · implement', 'a · m', 'a']
  expect(usually({ [keys[0]!]: [1_227_000], 'a · m': [7_000, 9_000, 33_000, 33_000, 1_227_000], a: [7_000, 33_000, 40_000] }, keys)).toBeNull()
  expect(usually({ [keys[0]!]: [600_000, 1_227_000, 900_000], 'a · m': [7_000, 9_000, 33_000] }, keys)).toBe(15)
})
test('eta: usually has no figure for a run whose description names no stage, since that key pools unrelated tasks', () => {
  const keys = keysOf('a', 'm', 'Pricing copy')
  expect(keys[0]).toBe('a · m · ')
  expect(usually({ [keys[0]]: [7_000, 9_000, 33_000, 1_227_000], 'a · m': [7_000, 9_000, 33_000] }, keys)).toBeNull()
})
test('eta: a median under a minute is 0, never rounded up to a minute', () => {
  expect(usually({ k: [20_000, 33_000, 45_000] }, ['k'])).toBe(0)
  expect(usually({ k: [60_000, 90_000, 120_000] }, ['k'])).toBe(2)
})

test('eta: stageOf matches as main does, so a non-ASCII letter beside a word does not block it', () => {
  expect(stageOf('préfix the cache')).toBe('fix'); expect(stageOf('api fixé')).toBe('fix'); expect(stageOf('fix_tests')).toBe('')
  expect(stageOf('api évaluer c1', ['évaluer'])).toBe('évaluer'); expect(stageOf('api x', [''])).toBe('')
})
