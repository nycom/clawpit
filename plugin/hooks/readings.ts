// The per-turn readings kept in clawpit's own `readings` atom, so a plugin reload (which clears module memory but not
// $.state) keeps the turn and session figures, the tests reading, the context history and the step logs.
import type { SavvyRun, TestStat } from '../types'
import type { Logs } from './track/steplog'
import type { TurnState } from './track/turn'

// v: the shape's version; a value of any other shape (another clawpit's, or junk) is not taken.
export type Readings = { v: 1; turn: TurnState; tests: TestStat | null; ctxHistory: number[]; logs: Logs }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

// What to write: the step logs only of runs savvy still lists, so the atom stays as small as savvy's own list.
export const readingsFor = (turn: TurnState, tests: TestStat | null, ctxHistory: number[], logs: Logs, runs: readonly SavvyRun[]): Readings => {
  const ids = new Set(runs.map(r => r.id))
  return { v: 1, turn, tests, ctxHistory, logs: Object.fromEntries(Object.entries(logs).filter(([id]) => ids.has(id))) }
}

// A written value, or null when it is not one this clawpit wrote.
export const readingsOf = (v: unknown): Readings | null => {
  if (!isObj(v) || v.v !== 1 || !isObj(v.turn) || !isObj(v.turn.session) || !isObj(v.logs)) return null
  const s = v.turn.session
  if (!num(s.turns) || !num(s.tokens) || !num(s.agentMs)) return null
  if (v.tests !== null && !(isObj(v.tests) && num(v.tests.passed) && num(v.tests.failed) && num(v.tests.at))) return null
  if (!Array.isArray(v.ctxHistory) || !v.ctxHistory.every(num)) return null
  if (!Object.values(v.logs).every(Array.isArray)) return null
  return v as Readings
}
