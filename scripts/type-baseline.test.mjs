import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A scratch root holding the script, a baseline folder and a fake `claude` that prints `validate.txt` (with the
// root's absolute path, as the real validate does) and exits with the code in `validate.code`; its version is in `version.txt`.
const scratch = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'type-baseline-')))
  mkdirSync(join(d, 'scripts/type-baseline'), { recursive: true })
  mkdirSync(join(d, 'bin'))
  cpSync('scripts/type-baseline.sh', join(d, 'scripts/type-baseline.sh'))
  writeFileSync(join(d, 'bin/claude'), '#!/usr/bin/env bash\nif [[ $1 == --version ]]; then echo "$(cat version.txt 2>/dev/null || echo 2.1.330) (Claude Code)"; exit 0; fi\nsed "s#@ROOT@#$PWD#g" validate.txt\nexit "$(cat validate.code 2>/dev/null || echo 0)"\n')
  chmodSync(join(d, 'bin/claude'), 0o755)
  return d
}
// The caller's TYPE_BASELINE_STRICT is dropped, so a test sees strict mode only where it sets it.
const runWith = (env, d, ...args) => {
  const { TYPE_BASELINE_STRICT: _, ...base } = process.env
  return spawnSync('bash', ['scripts/type-baseline.sh', ...args], { cwd: d, env: { ...base, ...env, PATH: `${join(d, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' })
}
const run = (d, ...args) => runWith({}, d, ...args)
// Validate output for plugin/: one block per file, each error on its own `line N, column M` line.
const output = files => Object.entries(files).map(([file, errors]) => [
  `Validating hooks: @ROOT@/plugin/${file}`, '', `⚠ Found ${errors.length} warnings:`, '',
  ...errors.map(([at, e]) => `  ❯ line ${at}, column 3: ${e}`), '',
].join('\n')).join('\n')
const A = 'error TS2345: Argument of type \'string | undefined\' is not assignable to parameter of type \'string\'.'
const B = 'error TS2322: Type \'Role | undefined\' is not assignable to type \'Role\'.'
const C = 'error TS18048: \'x\' is possibly \'undefined\'.'
const baseline = { 'hooks/a.ts': [[10, A], [12, A]], 'hooks/b.ts': [[4, B]] }
const withBaseline = files => {
  const d = scratch()
  writeFileSync(join(d, 'validate.txt'), output(baseline))
  assert.equal(run(d, 'write', 'plugin').status, 0)
  writeFileSync(join(d, 'validate.txt'), output(files))
  return d
}
const inScratch = (files, check) => { const d = withBaseline(files); try { check(run(d, 'check', 'plugin'), d) } finally { rmSync(d, { recursive: true, force: true }) } }

test('type baseline: write names the Claude Code it ran, then keeps one sorted entry per error, with the file relative to the repo and no line numbers', () => {
  inScratch(baseline, (_, d) => {
    const text = readFileSync(join(d, 'scripts/type-baseline/plugin.txt'), 'utf8')
    assert.equal(text, ['# claude 2.1.330', `plugin/hooks/a.ts: ${A}`, `plugin/hooks/a.ts: ${A}`, `plugin/hooks/b.ts: ${B}`, ''].join('\n'))
    assert.ok(!text.includes(d), 'no absolute path')
  })
})

test('type baseline: the same errors pass, even when they moved to other lines', () => {
  inScratch({ 'hooks/a.ts': [[40, A], [99, A]], 'hooks/b.ts': [[1, B]] }, r => assert.equal(r.status, 0, r.stdout + r.stderr))
})

test('type baseline: a new error fails and names it', () => {
  inScratch({ ...baseline, 'hooks/c.ts': [[2, C]] }, r => {
    assert.equal(r.status, 1)
    assert.match(r.stdout, /new type error[\s\S]*plugin\/hooks\/c\.ts: error TS18048/)
  })
})

test('type baseline: one more copy of a known error fails', () => {
  inScratch({ ...baseline, 'hooks/a.ts': [[10, A], [12, A], [14, A]] }, r => {
    assert.equal(r.status, 1)
    assert.match(r.stdout, /new type error[\s\S]*plugin\/hooks\/a\.ts: error TS2345/)
  })
})

test('type baseline: one fix plus one new error fails, though the count is the same', () => {
  inScratch({ 'hooks/a.ts': [[10, A], [12, A]], 'hooks/c.ts': [[2, C]] }, r => {
    assert.equal(r.status, 1)
    assert.match(r.stdout, /new type error[\s\S]*plugin\/hooks\/c\.ts/)
  })
})

test('type baseline: a fixed error fails and asks to regenerate the baseline', () => {
  inScratch({ 'hooks/a.ts': [[10, A], [12, A]] }, r => {
    assert.equal(r.status, 1)
    assert.match(r.stdout, /fixed[\s\S]*plugin\/hooks\/b\.ts: error TS2322[\s\S]*bash scripts\/type-baseline\.sh write plugin/)
  })
})

test('type baseline: a failing validate fails the check', () => {
  inScratch(baseline, (_, d) => {
    writeFileSync(join(d, 'validate.code'), '1')
    assert.notEqual(run(d, 'check', 'plugin').status, 0)
  })
})

test('type baseline: a missing baseline or a bad argument fails', () => {
  const d = scratch()
  try {
    writeFileSync(join(d, 'validate.txt'), output(baseline))
    assert.notEqual(run(d, 'check', 'plugin').status, 0)
    assert.notEqual(run(d, 'check').status, 0)
    assert.notEqual(run(d, 'nope', 'plugin').status, 0)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('type baseline: under another Claude Code the differences show and gate nothing', () => {
  inScratch({ 'hooks/a.ts': [[10, A]], 'hooks/c.ts': [[2, C]] }, (_, d) => {
    writeFileSync(join(d, 'version.txt'), '2.1.400')
    const r = run(d, 'check', 'plugin')
    assert.equal(r.status, 0, r.stdout)
    assert.match(r.stdout, /is for Claude Code 2\.1\.330, this is 2\.1\.400[\s\S]*only under 2\.1\.400:\n.*hooks\/c\.ts[\s\S]*only under 2\.1\.330:\n.*hooks\/a\.ts[\s\S]*hooks\/b\.ts/)
  })
})

test('type baseline: TYPE_BASELINE_STRICT=1 fails under another Claude Code', () => {
  inScratch(baseline, (_, d) => {
    writeFileSync(join(d, 'version.txt'), '2.1.400')
    const r = runWith({ TYPE_BASELINE_STRICT: '1' }, d, 'check', 'plugin')
    assert.equal(r.status, 1, r.stdout)
    assert.equal(runWith({ TYPE_BASELINE_STRICT: '0' }, d, 'check', 'plugin').status, 0, 'only 1 turns strict on')
    assert.match(r.stdout, /is for Claude Code 2\.1\.330, this is 2\.1\.400/)
  })
})

test('type baseline: a list with no header gates nothing, and fails under TYPE_BASELINE_STRICT=1', () => {
  inScratch(baseline, (_, d) => {
    const list = join(d, 'scripts/type-baseline/plugin.txt')
    writeFileSync(list, readFileSync(list, 'utf8').split('\n').slice(1).join('\n'))
    const strict = env => runWith(env, d, 'check', 'plugin')
    assert.equal(strict({}).status, 0)
    const r = strict({ TYPE_BASELINE_STRICT: '1' })
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stdout, /is for Claude Code unknown/)
  })
})

test('type baseline: validate output with no file lines fails, as it checked nothing', () => {
  inScratch(baseline, (_, d) => {
    writeFileSync(join(d, 'validate.txt'), 'all good\n')
    const r = run(d, 'check', 'plugin')
    assert.equal(r.status, 1)
    assert.match(r.stdout, /no 'Validating' line/)
  })
})

test('type baseline: a trailing slash on the folder names the same list', () => {
  inScratch(baseline, (_, d) => assert.equal(run(d, 'check', 'plugin/').status, 0))
})
