import { test, expect } from 'claude-code/testing'
import { SAVVY_CONTRACT, contractReader } from '../hooks/contract'

const NEWER = 'clawpit: savvy-progress writes atom contract 2; this clawpit knows 1, so it reads only the atoms it knows'

test('contract: this clawpit knows savvy-progress atom contract 1', () => {
  expect(SAVVY_CONTRACT).toBe(1)
})

test('contract: a whole number from 1 is the contract; anything else reads as today\'s 1', () => {
  const lines: string[] = [], read = contractReader(l => { lines.push(l) })
  expect(read(1)).toBe(1)
  for (const v of [undefined, null, 0, -1, 1.5, '2', NaN, Infinity, {}, [2]]) expect(read(v)).toBe(1)
  expect(lines).toEqual([])
})

test('contract: a higher number is kept and logged once per load, whatever comes after', () => {
  const lines: string[] = [], read = contractReader(l => { lines.push(l) })
  expect(read(2)).toBe(2); expect(read(2)).toBe(2); expect(read(3)).toBe(3); expect(read(1)).toBe(1)
  expect(lines).toEqual([NEWER])
  const again: string[] = []
  contractReader(l => { again.push(l) })(2)
  expect(again).toEqual([NEWER])
})
