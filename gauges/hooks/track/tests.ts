import type { TestStat } from '../../types'
import { clip, oneLine } from '../text'

type Count = { passed: number; failed: number }
type Summary = (streams: string[]) => Count | null

// The last match of `re` in the first stream that has one.
const last = (re: RegExp, streams: string[]): RegExpMatchArray | null => {
  for (const s of streams) { const all = [...s.matchAll(new RegExp(re, 'gim'))]; if (all.length) return all[all.length - 1] }
  return null
}

// Summary lines are matched whole (`m` flag, ^ to $), so a count inside other output, a commit subject say, never reads as one.
// A pair of lines, one count each; one missing count is zero.
const pair = (pass: RegExp, fail: RegExp): Summary => streams => {
  const p = last(pass, streams), f = last(fail, streams)
  return p || f ? { passed: p ? Number(p[1]) : 0, failed: f ? Number(f[1]) : 0 } : null
}
// One line that lists its counts: "1 failed, 3 passed", "1 failed | 3 passed"; errors count as failed. A list with
// neither passed nor failed in it reads as none.
const listed = (line: RegExp): Summary => streams => {
  const m = last(line, streams), of = (word: string) => m && new RegExp(String.raw`(\d+) ${word}\b`).exec(m[1] ?? '')
  const p = of('passed'), f = of('failed'), e = of('errors?')
  return p || f || e ? { passed: p ? Number(p[1]) : 0, failed: (f ? Number(f[1]) : 0) + (e ? Number(e[1]) : 0) } : null
}
const COUNTS = String.raw`((?:\d+ \w+(?:,\s*|\s*\|\s*)?)+)`
const bun = pair(/^\s*(\d+) pass\s*$/, /^\s*(\d+) fail\s*$/)
const node = pair(/^ℹ pass (\d+)\s*$/, /^ℹ fail (\d+)\s*$/)
const bare = pair(/^\s*(\d+) passed(?: \([\d.]+m?s\))?\s*$/, /^\s*(\d+) failed\s*$/)    // playwright
const mocha = pair(/^\s*(\d+) passing(?: \(\d+m?s\))?\s*$/, /^\s*(\d+) failing\s*$/)
const ava = pair(/^\s*(\d+) tests? passed\s*$/, /^\s*(\d+) tests? failed\s*$/)
const pytest = listed(new RegExp(String.raw`^=*\s*${COUNTS} in [\d.]+s(?: \([^)]*\))?\s*=*\s*$`))
const jest = listed(new RegExp(String.raw`^Tests:\s+${COUNTS}\s*$`))
const vitestLine = listed(new RegExp(String.raw`^\s*Tests\s+${COUNTS}\s*\(\d+\)\s*$`))
const countsOnly = listed(new RegExp(String.raw`^\s*${COUNTS}\s*$`))
const vitest: Summary = s => vitestLine(s) ?? countsOnly(s) ?? bare(s)
const mvn: Summary = streams => {
  const m = last(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+)/, streams)
  if (!m) return null
  const failed = Number(m[2]) + Number(m[3])
  return { passed: Number(m[1]) - failed, failed }
}
// One line per crate, so the lines add up, from the first stream that has any.
const cargo: Summary = streams => {
  for (const s of streams) {
    const all = [...s.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed;/gm)]
    if (all.length) return all.reduce((c, m) => ({ passed: c.passed + Number(m[1]), failed: c.failed + Number(m[2]) }), { passed: 0, failed: 0 })
  }
  return null
}
// A package script may run any of them: the first format that reads wins.
const any: Summary = s => mvn(s) ?? cargo(s) ?? jest(s) ?? vitestLine(s) ?? pytest(s) ?? node(s) ?? bun(s) ?? mocha(s) ?? ava(s) ?? countsOnly(s) ?? bare(s)

// A runner counts only at a command position: a command's start, after &&, ||, ;, | or a newline, past any VAR=value
// assignments and npx, pnpm, yarn, bunx or python -m. go test and Gradle print no counted summary, so neither is listed.
const END = String.raw`(?![\w./-])`
const RUNNERS: [RegExp, Summary][] = [
  [new RegExp(String.raw`^vitest${END}`), vitest],
  [new RegExp(String.raw`^jest${END}`), jest],
  [new RegExp(String.raw`^(?:pytest|py\.test)${END}`), pytest],
  [new RegExp(String.raw`^playwright\s+test${END}`), bare],
  [new RegExp(String.raw`^mocha${END}`), mocha],
  [new RegExp(String.raw`^ava${END}`), ava],
  [new RegExp(String.raw`^cargo\s+test${END}`), cargo],
  [/^(?:\.\/)?mvnw?\s(?:.*\s)?test\b/, mvn],
  [/^(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test(?!\w)/, any],
  [new RegExp(String.raw`^claude\s+plugin\s+test${END}`), bun],
]
const WRAPPER = /^(?:[A-Za-z_]\w*=\S*\s+|(?:npx|bunx|pnpm(?:\s+(?:exec|dlx))?|yarn(?:\s+dlx)?|python3?\s+-m)\s+)/
const summaryOf = (command: string): Summary | null => {
  // Quoted text is an argument, never a command, so a quoted | or && splits nothing.
  const segments = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, 'Q').split(/&&|\|\||[;|\n]/)
  for (const seg of segments) {
    let rest = seg.trim()
    for (;;) {
      const hit = RUNNERS.find(([re]) => re.test(rest))
      if (hit) return hit[1]
      const w = WRAPPER.exec(rest)
      if (!w) break
      rest = rest.slice(w[0].length)
    }
  }
  return null
}

// One failing test per line: bun and `claude plugin test`, node:test, pytest, jest and vitest, playwright (the part after the last ›).
const TIME = String.raw`(?:\s+[[(][\d.]+\s*m?s[\])])?\s*$`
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
  const summary = summaryOf(command)
  if (!summary) return null
  const out = [stdout, stderr], c = summary(out)
  if (!c) return null
  const names = c.failed ? failedNames(out) : []
  return names.length ? { ...c, at, failedNames: names } : { ...c, at }
}
