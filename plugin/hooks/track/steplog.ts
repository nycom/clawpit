import type { Activity, LogLine, SavvyRun } from '../../types'
import { oneLine } from '../text'

export type Logs = Record<string, LogLine[]>  // by run id

// Thirty lines a run, ten of them tool lines at most; past thirty a tool line goes first, oldest first, so tool use never
// pushes out a step, try, question or failure. A log with no tool line is cut as it always was: its newest thirty.
const MAX = 30, TOOLS = 10
const cap = (lines: LogLine[]): LogLine[] => {
  let tools = 0
  const out = lines.filter(l => l.kind !== 'tool' || ++tools <= TOOLS)
  for (let i = out.length - 1; out.length > MAX && i >= 0; i--) if (out[i]?.kind === 'tool') out.splice(i, 1)
  return out.slice(0, MAX)
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export const diff = (logs: Logs, prev: SavvyRun[], next: SavvyRun[], parents: Record<string, string>, at: number): Logs => {
  const before = new Map(prev.map(r => [r.id, r]))
  const out: Logs = {}
  for (const r of next) out[r.id] = logs[r.id] ?? []
  const add = (id: string, kind: LogLine['kind'], text: string) => {
    if (out[id]) out[id] = cap([{ kind, text: oneLine(text).slice(0, 200), at }, ...out[id]])
  }
  for (const r of next) {
    const p = before.get(r.id)
    const why = oneLine(r.failNote || r.stepNote).slice(0, 160)
    const tail = why ? `: ${why}` : ''
    if (r.stepNote && r.stepNote !== p?.stepNote) add(r.id, 'step', r.stepNote)
    if ((r.failedAttempts ?? 0) > (p?.failedAttempts ?? 0)) add(r.id, 'try', `Try ${r.failedAttempts} failed${tail}`)
    if (r.blocked && r.blocked !== p?.blocked) add(r.id, 'ask', `Asked: ${r.blocked}`)
    if (r.status === 'failed' && p?.status !== 'failed') {
      const where = r.stepTotal ? ` at step ${(r.stepDone ?? 0) + 1} of ${r.stepTotal}` : ''
      add(r.id, 'fail', `Failed${where}${tail}`)
      const parent = parents[r.id]
      if (parent) add(parent, 'helper', `Helper "${oneLine(r.description).slice(0, 60)}" failed after ${mmss((r.endedAt ?? at) - r.startedAt)}${tail}`)
    }
  }
  return out
}

// A worker's tool use, for the many that never report a step: only a run savvy lists has a log (diff gives each one),
// a tool with no description adds nothing, and a repeat of the newest line is dropped, so a run of reads stays one line.
export const toolLine = (logs: Logs, id: string, a: Activity): Logs => {
  const old = logs[id], text = oneLine(`${a.verb} ${a.target}`).slice(0, 200)
  if (!old || a.kind === 'other' || (old[0]?.kind === 'tool' && old[0].text === text)) return logs
  return { ...logs, [id]: cap([{ kind: 'tool', text, at: a.at }, ...old]) }
}
