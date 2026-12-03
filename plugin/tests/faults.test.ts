import { test, expect } from 'claude-code/testing'
import { faultsOf } from '../hooks/faults'

test('faults: every error is counted; each call site logs only its first', () => {
  const lines: unknown[][] = [], f = faultsOf('clawpit', (...a) => { lines.push(a) })
  const a = new Error('a'), b = new Error('b')
  expect(f.count()).toBe(0)
  f.fault('boot', a); f.fault('boot', b); f.fault('tool.call', b)
  expect(f.count()).toBe(3)
  expect(lines).toEqual([['clawpit: boot:', a], ['clawpit: tool.call:', b]])
})
