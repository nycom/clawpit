import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
const pins = [...ci.matchAll(/@anthropic-ai\/claude-code@(\d+\.\d+\.\d+)/g)].map(m => m[1])
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0

test('ci: the plugins are tested on the README floor and on a newer Claude Code', () => {
  const floor = /Claude Code (\d+\.\d+\.\d+) or later/.exec(readFileSync(join(ROOT, 'README.md'), 'utf8'))?.[1]
  assert.ok(floor, 'README names a floor')
  assert.equal(pins[0], floor, 'the gating checks job runs the floor')
  assert.ok(pins.slice(1).some(p => newer(p, floor)), `a later job runs a version above ${floor}: ${pins}`)
})

test('ci: release and beta wait on the floor checks', () => {
  assert.match(ci, /release:\n(?:.*\n)*?\s+needs: checks\n/)
  assert.match(ci, /beta:\n(?:.*\n)*?\s+needs: \[checks, versions\]\n/)
})

test('ci: the type-error lists are written with the Claude Code the gating job pins', () => {
  for (const dir of ['plugin', 'gauges'])
    assert.equal(readFileSync(join(ROOT, `scripts/type-baseline/${dir}.txt`), 'utf8').split('\n')[0], `# claude ${pins[0]}`, `${dir}: bump the pin and run bash scripts/type-baseline.sh write ${dir} together`)
})
