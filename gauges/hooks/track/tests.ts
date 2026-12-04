import type { TestStat } from '../../types'
import { clip, oneLine } from '../text'

// A runner counts only at a command position: a command's start, after &&, ||, ;, | or a newline, past wrappers (VAR=value,
// env, time, timeout N, npx, uv run, python -m, docker compose run …) and any path. go test and Gradle print no counted summary.
const RUNNER = /^(?:\S*\/)?(?:vitest|jest|pytest|py\.test|mocha|ava|playwright\s+test|cargo\s+test|mvnw?\s(?:.*\s)?test|claude\s+plugin\s+test)(?![\w.-])|^(?:npm|pnpm|yarn|bun)(?:\s+(?:--prefix|-w|--workspace|--filter|-F|-C|--dir|workspace)\s+\S+|\s+-\S+)*(?:\s+run(?:\s+-\S+)*)?\s+test(?!\w)/
const WRAPPER = /^(?:\w+=\S*|env|time|cross-env|timeout(?:\s+-\S+)*\s+\S+|(?:npx|bunx)(?:\s+-\S+)*|(?:pnpm|yarn)(?:\s+(?:exec|dlx))?|(?:uv|poetry|pipenv|hatch|pdm)\s+run(?:\s+-\S+)*|(?:\S*\/)?python[\d.]*\s+-m|coverage\s+run(?:\s+-\S+)*?\s+-m|docker(?:-compose|\s+compose)\s+(?:run|exec)(?:\s+-\S+)*\s+\S+)\s+/
// Quoted text is an argument, never a command, so a quoted | or && splits nothing.
const isRun = (command: string) => command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, 'Q').split(/&&|\|\||[;|\n]/).some(seg => {
  let rest = seg.trim(), w: RegExpExecArray | null
  while (!RUNNER.test(rest) && (w = WRAPPER.exec(rest))) rest = rest.slice(w[0].length)
  return RUNNER.test(rest)
})

// A summary line holds only counts: an optional label, "N word" items joined by , | or ;, then an optional time; or
// node:test's 'ℹ pass 3'. So a count inside other output, a commit subject say, never reads as one.
const ITEM = String.raw`\d+ (?:tests? )?[a-z]+(?: out)?`
const SUMMARY = new RegExp(String.raw`^[\s=]*(?:Tests:?\s+|test result: \w+\.\s+)?${ITEM}(?:\s*[,|;]\s*${ITEM})*(?:[;,]?\s*(?:finished )?in [\d.]+\w*)?(?:\s*\([^)]*\))?[\s=]*$|^ℹ (?:pass|fail) \d+\s*$`, 'i')
const PASS = /(\d+) (?:tests? )?pass(?:ed|ing)?\b|ℹ pass (\d+)/i, FAIL = /(\d+) (?:tests? )?fail(?:ed|ing|ures?)?\b|ℹ fail (\d+)/i, ERRORS = /(\d+) errors?\b/i
const n = (re: RegExp, line = '') => { const m = re.exec(line); return m ? Number(m[1] ?? m[2]) : 0 }
// The last summary line with each count, from the first stream that has one; errors count as failed beside a count.
const countsOf = (streams: string[]): { passed: number; failed: number } | null => {
  const mvn = streams.map(s => [...s.matchAll(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+)/gi)].at(-1)).find(Boolean)
  if (mvn) { const failed = Number(mvn[2]) + Number(mvn[3]); return { passed: Number(mvn[1]) - failed, failed } }
  // cargo prints one line per crate and doc tests: they add up.
  const cargo = streams.map(s => [...s.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed/gm)]).find(m => m.length)
  if (cargo) return cargo.reduce((c, m) => ({ passed: c.passed + Number(m[1]), failed: c.failed + Number(m[2]) }), { passed: 0, failed: 0 })
  const lines = streams.map(s => s.split('\n').filter(l => SUMMARY.test(l)).reverse())
  const find = (re: RegExp) => lines.map(ls => ls.find(l => re.test(l))).find(Boolean)
  // pytest with only errors ends its line in its time: "1 error in 0.5s".
  const p = find(PASS), f = find(FAIL), e = p || f ? undefined : find(/\d+ errors?\b.* in [\d.]+\w*\W*$/i)
  return p || f || e ? { passed: n(PASS, p), failed: n(FAIL, f) + n(ERRORS, f ?? p ?? e) } : null
}

// One failing test per line: bun and `claude plugin test`, node:test, pytest, jest and vitest, playwright (the part after the last ›).
const TIME = String.raw`(?:\s+[[(][\d.]+\s*[a-z]+[\])])?\s*$`
const FAILED = [
  new RegExp(String.raw`^\s*\(fail\)\s+(.+?)${TIME}`),
  new RegExp(String.raw`^\s*✖\s+(?!failing tests:)(.+?)${TIME}`),
  /^FAILED\s+(\S+)/,
  new RegExp(String.raw`^\s*[✕×]\s+(.+?)${TIME}`),
  new RegExp(String.raw`^\s*✘\s.*›\s*(.+?)${TIME}`),
]
const NAMES_MAX = 5, NAME_MAX = 80
const failedNames = (streams: string[]): string[] => {
  const out: string[] = []
  for (const line of streams.join('\n').split('\n')) {
    const m = FAILED.map(re => line.match(re)).find(Boolean), name = m ? clip(oneLine(m[1]), NAME_MAX) : ''
    if (name && !out.includes(name)) out.push(name)
    if (out.length === NAMES_MAX) break
  }
  return out
}

export const parseTests = (command: string, stdout: string, stderr: string, at: number): TestStat | null => {
  if (!isRun(command)) return null
  const out = [stdout, stderr].map(s => s.replace(/\u001b\[[0-9;]*m/g, '')), c = countsOf(out)
  if (!c) return null
  const names = c.failed ? failedNames(out) : []
  return names.length ? { ...c, at, failedNames: names } : { ...c, at }
}
