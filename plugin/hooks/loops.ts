import type { Crew, CrewAgent, LoopPlan, Mascot, Ui } from '../types'
import { alertsOf, helpersOf, sessionFirst } from './model'
import { IDLE_ARM_MS } from './track/turn'

export const BUDGET = { walkers: 3, walkersOnBeat: 2, max: 12 }

const newestFirst = (a: CrewAgent, b: CrewAgent) => b.startedAt - a.startedAt
const waited = (a: CrewAgent) => a.waitingSince ?? a.startedAt

// The newest need's start: the session's, an agent's or a helper's; -Infinity with none.
const newestNeed = (crew: Crew) => Math.max(crew.sessionNeed?.since ?? -Infinity,
  ...[...crew.agents, ...crew.agents.flatMap(helpersOf)].filter(a => a.state === 'need').map(a => a.waitingSince ?? a.startedAt))

// A need's beat window: the turn's (`armed`), or ten minutes from the newest need, whichever ends later.
export const needArmed = (crew: Crew, now: number, armed: boolean): boolean => armed || now - newestNeed(crew) < IDLE_ARM_MS

// With the `animations` setting off nothing loops, as with an idle crew. `needArm` is needArmed's answer; a failure keeps `armed`.
export const pickLoops = (crew: Crew, ui: Ui, busy: boolean, armed: boolean, animations = true, needArm = armed): LoopPlan => {
  const { running } = crew.counts, { need, failed } = alertsOf(crew)
  // A need beats while a turn runs and for its armed window, then it goes still.
  const needBeat = need > 0 && (busy || needArm)
  // At full size only what gets an alert chip beats: a failed helper has none, so it neither pulses nor cuts the walkers.
  const beat = needBeat || (ui.size === 'full' ? crew.counts.failed > 0 : failed > 0) && armed
  if (!animations || (!(busy || running > 0) && !beat)) return { walkers: [], chipPulse: false, ring: null, mascot: 'still', count: 0 }

  const tops = crew.agents.filter(a => a.state === 'running').sort(newestFirst)
  const helpers = crew.agents.filter(a => ui.paneOpen && !ui.shut.includes(a.id)).flatMap(helpersOf).filter(h => h.state === 'running').sort(newestFirst)
  const topIds = new Set(tops.map(a => a.id))
  let walkers = [...tops, ...helpers].slice(0, beat || need > 0 ? BUDGET.walkersOnBeat : BUDGET.walkers).map(a => a.id)

  const chipPulse = beat && ui.size === 'full'
  // One ring, on the longest waiter: an agent or the main session.
  const waiter = crew.agents.filter(a => a.state === 'need').sort((a, b) => waited(a) - waited(b))[0]
  const ring = !ui.paneOpen || !needBeat ? null : sessionFirst(crew, waiter && waited(waiter)) ? 'session' : waiter?.id ?? null
  const mascot: Mascot = ui.size === 'full' ? 'still' : need > 0 ? (needBeat ? 'hop' : 'still') : failed > 0 ? (armed ? 'sway' : 'still') : walkers.length ? 'walk' : 'still'

  const count = (w: string[]) =>
    (ui.size === 'full' ? w.filter(id => topIds.has(id)).length : 0) + (ui.paneOpen ? w.length : 0) +
    (chipPulse ? 1 : 0) + (ring ? 1 : 0) + (mascot !== 'still' ? 1 : 0)
  while (walkers.length && count(walkers) > BUDGET.max) walkers = walkers.slice(0, -1)
  return { walkers, chipPulse, ring, mascot, count: count(walkers) }
}
