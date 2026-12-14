import type { ContextStat } from '../../types'

export type CtxInput = { percent?: number; tokens?: number; window?: number; breakdown?: { percentage: number; totalTokens: number; rawMaxTokens: number; autoCompactThreshold?: number; isAutoCompactEnabled: boolean; categories: { name: string; tokens: number; kind: string }[] } }

export const pushTurn = (history: number[], totalTokens: number): number[] =>
  totalTokens < (history.at(-1) ?? -Infinity) ? [totalTokens] : [...history, totalTokens].slice(-10)

// Callers pass at least one value.
const median = (s: number[]) => { const h = s.length >> 1; return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2 }

const turnsLeftOf = (b: NonNullable<CtxInput['breakdown']>, used: number, history: number[]): number | null => {
  if (history.length < 3) return null
  const growth = history.slice(1).map((t, i) => t - history[i]!).filter(d => d > 0).sort((a, b) => a - b)
  if (!growth.length) return null
  return Math.max(0, Math.floor(((b.autoCompactThreshold ?? b.rawMaxTokens) - used) / median(growth)))
}

// The tokens in use: the last request's real count, else (a fresh or just-compacted window) the breakdown's estimate.
// The real count leaves out what came after that request (its answer, a tool's result), which the estimate counts: the higher wins.
export const usedOf = (c: CtxInput): number | undefined =>
  c.tokens === undefined ? c.breakdown?.totalTokens : Math.max(c.tokens, c.breakdown?.totalTokens ?? 0)

// The reading a compaction leaves, from its own size after: the engine installs it only once the hooks return, so a usage
// read inside the hook still sees the old window. No real count until the next response; the msgs share is gone with them.
export const afterCompaction = (c: CtxInput, tokensAfter: number): CtxInput => ({
  window: c.window,
  percent: c.window ? Math.round(tokensAfter / c.window * 100) : undefined,
  breakdown: c.breakdown && { ...c.breakdown, totalTokens: tokensAfter, percentage: tokensAfter / c.breakdown.rawMaxTokens * 100, categories: [] },
})

export const contextOf = (c: CtxInput, history: number[]): ContextStat | null => {
  const b = c.breakdown
  // Against the compaction window, the one that runs out; the real count where there is one, unrounded (drawing rounds).
  const pct = b ? (c.tokens === undefined ? b.percentage : Math.min(100, usedOf(c)! / b.rawMaxTokens * 100)) : c.percent
  if (pct === undefined) return null
  const autoPct = b && b.isAutoCompactEnabled && b.autoCompactThreshold !== undefined ? Math.round(b.autoCompactThreshold / b.rawMaxTokens * 100) : null
  const msgs = b?.categories.find(r => r.name === 'Messages' && r.kind === 'used')
  return {
    pct,
    msgsPct: b && msgs ? Math.round(msgs.tokens / b.rawMaxTokens * 100) : null,
    turnsLeft: b ? turnsLeftOf(b, usedOf(c)!, history) : null,
    autoPct,
    alarm: Math.round(pct) >= Math.min(90, (autoPct ?? 97) - 7),   // the shown value: 89.6 reads 90%
  }
}

// `spoken`: the alt's words, where the panel's short "~7 left" reads "about 7 turns left".
export const contextText = (c: ContextStat | null, turns: number, spoken = false): string => {
  if (!c) return 'no reading yet'
  // Never a percent under the shown value: at or past it, the next turn compacts.
  if (c.alarm) return c.autoPct === null ? 'context nearly full' : Math.round(c.pct) >= c.autoPct ? 'compacts next turn' : `auto-compacts at ${c.autoPct}%`
  if (turns < 3) return 'learning your pace'
  const msgs = c.msgsPct === null ? '' : `${c.msgsPct}% msgs`
  return c.turnsLeft === null ? msgs : `${spoken ? `about ${c.turnsLeft} turns left` : `~${c.turnsLeft} left`}${msgs && ` · ${msgs}`}`
}
