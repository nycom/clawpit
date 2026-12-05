import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Per-conversation memory lives in the one object fresh() builds, which a reset replaces whole. A new module `let` in
// register.tsx would sit outside it and outlive a /clear, so each one left is named here with why it is not reset.
const KEPT = {
  caught: 'started again at each load',
  savvyContract: 'started again at each load',
  mem: 'the per-conversation object itself',
  booted: 'set by boot; reset() clears it, so the next hook boots again',
  gen: 'counts resets, so it must outlive them',
  benchOn: 'a setting, read at each load',
  animations: 'a setting, read at each load',
  answering: 'held only while one offer answer runs',
}
test('register-state: register.tsx keeps no module let outside fresh() but the ones named', () => {
  const lets = [...readFileSync('plugin/hooks/register.tsx', 'utf8').matchAll(/^let (\w+)/gm)].map(m => m[1])
  assert.deepEqual(lets.sort(), Object.keys(KEPT).sort())
})
