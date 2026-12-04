import { test, expect } from 'claude-code/testing'
import { parseTests } from '../hooks/track/tests'

test('tests: counts from common runners', () => {
  expect(parseTests('npm test', '179 pass\n0 fail', '', 5)).toEqual({ passed: 179, failed: 0, at: 5 })
  expect(parseTests('pytest -q', '3 failed, 41 passed in 2.1s', '', 5)).toEqual({ passed: 41, failed: 3, at: 5 })
  expect(parseTests('mvn -q test', 'Tests run: 12, Failures: 1, Errors: 1, Skipped: 0', '', 5)).toEqual({ passed: 10, failed: 2, at: 5 })
})
test('tests: counts fall back to stderr, and one missing count is zero', () => {
  expect(parseTests('vitest', '', '5 passed', 5)).toEqual({ passed: 5, failed: 0, at: 5 })
})
test('tests: a command that is not a test run, or output with no counts, records nothing', () => {
  expect(parseTests('ls', '3 passed', '', 5)).toBeNull(); expect(parseTests('npm test', 'done', '', 5)).toBeNull()
})
test('tests: stdout counts win over stderr when both carry them', () => {
  expect(parseTests('npm test', '5 passed', '9 passed', 5)).toEqual({ passed: 5, failed: 0, at: 5 })
})
test('tests: a failed run keeps the failing test names from common runners', () => {
  const names = (command: string, stdout: string, stderr = '') => parseTests(command, stdout, stderr, 5)?.failedNames
  expect(names('claude plugin test plugin', '(pass) text: clip [0.10ms]\n(fail) panel: wording [2.10ms]\n\n 243 pass\n 1 fail')).toEqual(['panel: wording'])
  expect(names('npm test', '✔ reads the store (0.4ms)\n✖ parses the cache key (1.2ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n\n✖ failing tests:\n\n✖ parses the cache key (1.2ms)')).toEqual(['parses the cache key'])
  expect(names('pytest -q', 'FAILED tests/test_db.py::test_connect - AssertionError: refused\n1 failed, 3 passed in 0.2s')).toEqual(['tests/test_db.py::test_connect'])
  expect(names('npx jest', '  ✓ adds (2 ms)\n  ✕ subtracts two numbers (5 ms)\nTests:       1 failed, 1 passed, 2 total')).toEqual(['subtracts two numbers'])
  expect(names('npx playwright test', '  ✘  2 [chromium] › tests/login.spec.ts:12:5 › login › rejects a bad password (1.2s)\n\n  1 failed\n  3 passed (4.1s)')).toEqual(['rejects a bad password'])
  // stdout, then stderr
  expect(names('npm test', '1 pass\n1 fail', '(fail) cache: evicts [1ms]')).toEqual(['cache: evicts'])
})
test('tests: node:test counts read as ℹ pass N and ℹ fail N', () => {
  expect(parseTests('npm run test:scripts', 'ℹ tests 4\nℹ pass 3\nℹ fail 1', '', 5)).toEqual({ passed: 3, failed: 1, at: 5 })
})
test('tests: at most five failing names, cleaned, deduplicated and cut to 80', () => {
  const out = [...Array.from({ length: 7 }, (_, i) => `(fail) t${i} [1ms]`), '(fail) t0 [1ms]', '7 fail'].join('\n')
  expect(parseTests('bun test', out, '', 5)!.failedNames).toEqual(['t0', 't1', 't2', 't3', 't4'])
  const long = parseTests('bun test', `(fail) a\u0007b ${'x'.repeat(100)} [1ms]\n1 fail`, '', 5)!.failedNames!
  expect(long[0].length).toBe(80); expect(long[0].startsWith('ab x')).toBe(true); expect(long[0].endsWith('…')).toBe(true)
})
test('tests: a passing run carries no failed names', () => {
  expect('failedNames' in parseTests('npm test', '(pass) a [1ms]\n1 pass\n0 fail', '', 5)!).toBe(false)
})
test('tests: a runner word outside a command position is not a test run', () => {
  expect(parseTests('cat pytest.ini && git log --oneline | head -3', 'abc123 fix: 3 failing checks', '', 5)).toBeNull()
  expect(parseTests('grep -rn "jest" docs/', 'docs/a.md:3: 12 passed', '', 5)).toBeNull()
  expect(parseTests('grep -rn "x | vitest" docs/', '12 passed', '', 5)).toBeNull()
  expect(parseTests('echo vitest', '12 passed', '', 5)).toBeNull()
  expect(parseTests('playwright install chromium', '3 passed', '', 5)).toBeNull()
})
test('tests: a runner counts at the start, after &&, ||, ; and |, and after npx, pnpm, yarn, bunx and python -m', () => {
  const ok = { passed: 4, failed: 1, at: 5 }, out = '1 failed, 4 passed in 0.3s'
  for (const c of ['pytest', 'cd api && pytest -q', 'false || pytest', 'make; pytest', 'true | pytest', 'python -m pytest', 'python3 -m pytest -x', 'CI=1 pytest'])
    expect(parseTests(c, out, '', 5)).toEqual(ok)
  for (const c of ['npx vitest run', 'pnpm vitest', 'pnpm exec vitest', 'yarn vitest', 'bunx vitest', 'pnpm test', 'yarn test', 'bun run test'])
    expect(parseTests(c, ' Tests  1 failed | 4 passed (5)', '', 5)).toEqual(ok)
})
test('tests: only a summary line counts, never a count inside other output', () => {
  // A commit subject in a test run's output is not its summary.
  expect(parseTests('pytest', 'abc123 fix: 3 failing checks\n4 passed in 0.2s', '', 5)).toEqual({ passed: 4, failed: 0, at: 5 })
  expect(parseTests('npx jest', 'log: 12 passed earlier\nTests:       2 failed, 9 passed, 11 total', '', 5)).toEqual({ passed: 9, failed: 2, at: 5 })
  expect(parseTests('npx jest', 'log: 12 passed earlier', '', 5)).toBeNull()
  expect(parseTests('npx mocha', '  7 passing (20ms)\n  2 failing', '', 5)).toEqual({ passed: 7, failed: 2, at: 5 })
  expect(parseTests('npx ava', '  3 tests passed\n  1 test failed', '', 5)).toEqual({ passed: 3, failed: 1, at: 5 })
  expect(parseTests('cargo test', 'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n\ntest result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s\ntest result: ok. 1 passed; 0 failed; 0 ignored', '', 5)).toEqual({ passed: 6, failed: 1, at: 5 })
  expect(parseTests('pytest', '==== 1 failed, 2 passed, 1 error, 3 warnings in 0.50s ====', '', 5)).toEqual({ passed: 2, failed: 2, at: 5 })
})
test('tests: go test and Gradle print no counted summary, so they are not read as test runs', () => {
  expect(parseTests('go test ./...', 'ok  \texample.com/a\t0.01s\n--- FAIL: TestB (0.00s)\nFAIL\texample.com/b\t0.02s', '', 5)).toBeNull()
  expect(parseTests('gradle test', '3 tests completed, 1 failed', '', 5)).toBeNull()
})
test('tests: a runner counts past wrappers, package-manager flags and a path', () => {
  const ok = { passed: 4, failed: 1, at: 5 }, out = '1 failed, 4 passed in 0.3s'
  for (const c of ['uv run pytest', 'poetry run pytest -x', 'pipenv run pytest', 'hatch run pytest', 'pdm run pytest', '.venv/bin/pytest', 'python3.12 -m pytest',
    'coverage run -m pytest', 'time pytest', 'timeout 300 pytest', 'env CI=1 pytest', 'cross-env CI=1 pytest', 'docker compose run --rm app pytest'])
    expect(parseTests(c, out, '', 5)).toEqual(ok)
  for (const c of ['./node_modules/.bin/vitest run', 'npx --yes vitest', 'npx -y vitest', 'npm --prefix web test', 'npm -w api test', 'npm run -s test',
    'pnpm -r test', 'pnpm --filter api test', 'yarn workspace api test'])
    expect(parseTests(c, out, '', 5)).toEqual(ok)
})
test('tests: any parenthesised duration, colour codes stripped, and errors alone are not a summary', () => {
  expect(parseTests('npx playwright test', '  5 passed (1.2m)', '', 5)).toEqual({ passed: 5, failed: 0, at: 5 })
  expect(parseTests('npx mocha', '  7 passing (1m)', '', 5)).toEqual({ passed: 7, failed: 0, at: 5 })
  expect(parseTests('npx vitest', '\u001b[32m 3 passed\u001b[39m\n\u001b[31m 1 failed\u001b[39m', '', 5)).toEqual({ passed: 3, failed: 1, at: 5 })
  expect(parseTests('npm test', '2 files, 10 errors', '', 5)).toBeNull()
  expect(parseTests('pytest', '==== 1 error in 0.5s ====', '', 5)).toEqual({ passed: 0, failed: 1, at: 5 })
  expect(parseTests('pytest', '2 errors in 1.20s', '', 5)).toEqual({ passed: 0, failed: 2, at: 5 })
  expect(parseTests('npx playwright test', '  ✘  1 [chromium] › a.spec.ts:3:1 › logs in (1.2m)\n  1 failed', '', 5)?.failedNames).toEqual(['logs in'])
})
