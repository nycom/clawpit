// The per-turn readings kept in clawpit's own `readings` atom, so a plugin reload (which clears module memory but not
// $.state) keeps the turn and session figures, the tests reading, the context history and the step logs.
import type { Readings, SavvyRun, TestStat } from '../types'
import type { Logs } from './track/steplog'
import type { TurnState } from './track/turn'

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

// What to write: the step logs only of runs savvy still lists, so the atom stays as small as savvy's own list. command:
// /reload-plugins was submitted at this count and its own row may follow it.
export const readingsFor = (session: string, turns: number, command: boolean, turn: TurnState, tests: TestStat | null, ctxHistory: number[], logs: Logs, runs: readonly SavvyRun[]): Readings => {
  const ids = new Set(runs.map(r => r.id))
  return { v: 1, session, turns, ...(command && { command: true as const }), turn, tests, ctxHistory, logs: Object.fromEntries(Object.entries(logs).filter(([id]) => ids.has(id))) }
}

// Whether no prompt went by between the write and a reload that reads the engine's count n. Where the engine keeps a slash
// command's row as a user row, $.session.turns() counts it, so /reload-plugins itself may add one to the count. The limit:
// where the engine does not count that row, a mark left by a reload that turned clawpit off lets a later reload, one prompt
// on, take back readings that prompt made stale.
export const noPromptSince = (r: Readings, n: number) => n === r.turns || (r.command === true && n === r.turns + 1)

// A written value, or null when it is not one this clawpit wrote.
export const readingsOf = (v: unknown): Readings | null => {
  if (!isObj(v) || v.v !== 1 || typeof v.session !== 'string' || !num(v.turns) || !isObj(v.turn) || !isObj(v.turn.session) || !isObj(v.logs)) return null
  if (v.command !== undefined && v.command !== true) return null
  const s = v.turn.session
  if (!num(s.turns) || !num(s.tokens) || !num(s.agentMs)) return null
  if (v.tests !== null && !(isObj(v.tests) && num(v.tests.passed) && num(v.tests.failed) && num(v.tests.at))) return null
  if (!Array.isArray(v.ctxHistory) || !v.ctxHistory.every(num)) return null
  if (!Object.values(v.logs).every(Array.isArray)) return null
  return v as Readings
}
