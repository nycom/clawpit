import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Per-conversation memory lives in the one object fresh() builds, which a reset replaces whole. Module state anywhere
// else in register.tsx would outlive a /clear, so each module variable and each module object or collection is named
// here with why it is not reset. One declaration per line, and no `var`, so the scan below sees every name.
const KEPT_LET = {
  caught: 'started again at each load',
  savvyContract: 'started again at each load',
  mem: 'the per-conversation object itself',
  booted: 'set by boot; reset() clears it, so the next hook boots again',
  gen: 'counts resets, so it must outlive them',
  benchOn: 'a setting, read at each load',
  animations: 'a setting, read at each load',
  answering: 'held only while one offer answer runs',
}
const KEPT_CONST = {
  UI0: "the ui atom's default, never changed",
  STATS0: "the stats atom's default, never changed",
  DRAWN: 'the usage fields the panel draws, never changed',
}
const src = readFileSync('plugin/hooks/register.tsx', 'utf8')
const names = re => [...src.matchAll(re)].map(m => m[1]).sort()

test('register-state: register.tsx keeps no module let outside fresh() but the ones named', () => {
  assert.deepEqual(names(/^let (\w+)/gm), Object.keys(KEPT_LET).sort())
  assert.equal(src.match(/^var\b/m), null, 'module var')
  assert.equal(src.match(/^let\s*[{[]/m), null, 'module let destructuring')
  // A second declarator after the first value, as in `let a = 0, b = 0`, at the top level of the line.
  for (const line of src.split('\n').filter(l => l.startsWith('let '))) {
    let depth = 0, seenValue = false
    for (const c of line.replace(/\/\/.*$/, '').replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''")) {
      if ('([{<'.includes(c)) depth++
      else if (')]}>'.includes(c)) depth--
      else if (c === '=') seenValue = true
      else if (c === ',' && depth === 0 && seenValue) assert.fail(`two declarations on one line: ${line}`)
    }
  }
})
test('register-state: register.tsx keeps no module object or collection but the ones named', () =>
  assert.deepEqual(names(/^(?:export )?const (\w+)(?::[^=]+)? = (?:new |\[|\{)/gm), Object.keys(KEPT_CONST).sort()))
