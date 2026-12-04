import { test, expect } from 'claude-code/testing'
import { faultsOf } from '../hooks/faults'

test('faults: every error is counted, the first is kept, and each call site logs one line of text', () => {
  const lines: string[] = [], f = faultsOf('clawpit', l => { lines.push(l) })
  const a = new Error('store down')
  expect(f.summary()).toBeNull()
  f.fault('boot', a); f.fault('boot', new Error('again')); f.fault('tool.call', { code: 7 })
  expect(f.summary()).toEqual({ count: 3, site: 'boot', message: 'store down' })
  expect(lines).toEqual([`clawpit: boot: ${a.stack}`, 'clawpit: tool.call: [object Object]'])
})

test('faults: a TypeError from an API the CLI lacks is no fault; any other error is', () => {
  const lines: string[] = [], f = faultsOf('clawpit', l => { lines.push(l) })
  f.unlessAbsent('config list', new TypeError("undefined is not an object (evaluating '$.config.list')"))
  expect(f.summary()).toBeNull(); expect(lines).toEqual([])
  f.unlessAbsent('config list', new Error('refused'))
  expect(f.summary()).toEqual({ count: 1, site: 'config list', message: 'refused' })
})
