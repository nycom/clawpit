// What the Agents pane draws, top to bottom, cut to the host's and the engine's size bounds.
import type { BgRow, Crew, CrewAgent, LoopPlan, Offer, Ui } from '../../types'
import { alertsOf, helpersOf, sessionFirst } from '../model'

type SectionName = 'need' | 'failed' | 'running' | 'background' | 'ended'
export type PaneItem =
  | { kind: 'head'; crew: Crew }
  | { kind: 'section'; name: SectionName; count: number; shut?: boolean; failed?: number }   // background: count is the active rows, failed apart
  | { kind: 'row'; agent: CrewAgent; walk: boolean; ring: boolean; open: boolean }
  | { kind: 'session'; question: string; since: number; ring: boolean }
  | { kind: 'drawer'; agent: CrewAgent }
  | { kind: 'helper'; agent: CrewAgent; walk: boolean; depth: 1 | 2 }
  | { kind: 'kids'; parentId: string; count: number; failed: number; need?: number; shut: boolean; costUsd: number }   // costUsd: every helper beneath, nested ones too
  | { kind: 'ended'; agent: CrewAgent }
  | { kind: 'bg'; row: BgRow; rule?: true }   // rule: the hairline over the first waiting row, under rows that run or failed
  | { kind: 'more'; section: SectionName; count: number; all?: true }   // all: pressed already, and the bounds still cut it
  | { kind: 'offer'; offer: Offer }
  | { kind: 'empty' }

// The desktop drops a pane past 262,144 characters of JSON and the engine blanks Clients past 100,000; both with margin.
export const HOST_MAX = 200_000, ENGINE_MAX = 90_000
const ROOT = { host: 1_000, engine: 100 }

type Size = { host: number; engine: number }
// `agents`: how many agents (or background rows) the item shows, counted into `+N more` when it is cut.
type Part = { item: PaneItem; fixed: boolean; agents: number }
type Group = { head: PaneItem; name: SectionName; count: number; body: Part[] }

// `background`: the rows to show (bgVisible's); not agents, so in no count, but they keep the pane off its empty state.
export const paneLayout = (crew: Crew, ui: Ui, loops: LoopPlan, cost: (item: PaneItem) => Size, offer?: Offer | null, background: BgRow[] = []): PaneItem[] => {
  // A setup question waits while anything needs you or has failed; it is never cut.
  const alerts = alertsOf(crew), ask: PaneItem[] = offer && !alerts.need && !alerts.failed ? [{ kind: 'offer', offer }] : []
  if (!crew.agents.length && !crew.ended.length && !crew.sessionNeed && !background.length) return [...ask, { kind: 'empty' }]
  const walk = (a: CrewAgent) => loops.walkers.includes(a.id)
  const rowParts = (a: CrewAgent): Part[] => {
    const shut = ui.shut.includes(a.id), hs = helpersOf(a), need = hs.filter(h => h.state === 'need').length
    return [
      { item: { kind: 'row', agent: a, walk: walk(a), ring: loops.ring === a.id, open: ui.open === a.id }, fixed: false, agents: 1 },
      ...(ui.open === a.id ? [{ item: { kind: 'drawer', agent: a } as PaneItem, fixed: true, agents: 0 }] : []),
      ...(shut ? [] : hs.map(h => ({ item: { kind: 'helper', agent: h, walk: walk(h), depth: h.parentId === a.id ? 1 : 2 } as PaneItem, fixed: false, agents: 1 }))),
      // Folded, the toggle names the waiting helpers it hides, so an alert always points at something visible.
      ...(hs.length
        ? [{ item: { kind: 'kids', parentId: a.id, count: hs.length, failed: hs.filter(h => h.state === 'failed').length, costUsd: hs.reduce((s, h) => s + h.costUsd, 0), ...(shut && need ? { need } : {}), shut } as PaneItem, fixed: false, agents: 0 }]
        : []),
    ]
  }
  // The main session's need sits with the waiting agents by wait; it is never cut and is not an agent.
  const sn = crew.sessionNeed
  const session: Part[] = sn ? [{ item: { kind: 'session', question: sn.question, since: sn.since, ring: loops.ring === 'session' }, fixed: true, agents: 0 }] : []
  const groups: Group[] = (['need', 'failed', 'running'] as const).flatMap(name => {
    const list = crew.agents.filter(a => a.state === name), parts = list.map(rowParts)
    if (name === 'need' && sn) { const at = list.findIndex(a => sessionFirst(crew, a.waitingSince)); parts.splice(at < 0 ? list.length : at, 0, session) }
    return parts.length ? [{ head: { kind: 'section', name, count: list.length } as PaneItem, name, count: list.length, body: parts.flat() }] : []
  })
  const bgFailed = background.filter(r => r.state === 'failed').length, firstWait = background.findIndex(r => r.state === 'scheduled')
  if (background.length) groups.push({ head: { kind: 'section', name: 'background', count: background.length - bgFailed, ...(bgFailed ? { failed: bgFailed } : {}) }, name: 'background', count: background.length,
    body: background.map((row, i) => ({ item: { kind: 'bg', row, ...(i === firstWait && i > 0 ? { rule: true as const } : {}) }, fixed: false, agents: 1 })) })
  if (crew.ended.length) {
    const shut = ui.shut.includes('ended')
    groups.push({ head: { kind: 'section', name: 'ended', count: crew.ended.length, shut }, name: 'ended', count: crew.ended.length,
      body: shut ? [] : crew.ended.flatMap((agent): Part[] => [{ item: { kind: 'ended', agent }, fixed: false, agents: 1 },
        ...(ui.open === agent.id ? [{ item: { kind: 'drawer', agent } as PaneItem, fixed: true, agents: 0 }] : [])]) })
  }

  const head: PaneItem = { kind: 'head', crew }
  // Fixed items and one `+N more` line per section are reserved first, so whatever is cut, the total stays in bounds.
  const reserved = [head, ...ask, ...groups.flatMap(g => [g.head, { kind: 'more', section: g.name, count: g.count } as PaneItem,
    ...g.body.filter(p => p.fixed).map(p => p.item)])]
  // ROOT: the pane's own Box around the items, its key and the JSON between them, which no item's cost holds.
  let used = reserved.map(cost).reduce((a, c) => ({ host: a.host + c.host, engine: a.engine + c.engine }), ROOT)
  // Needs you and Failed take the room first, then a section whose "+N more" was pressed, then the rest in pane order, so
  // a press never cuts an alert. Within a section the first row that does not fit ends it.
  const pressed = (g: Group) => !!ui.more?.includes(g.name), alert = (g: Group) => g.name === 'need' || g.name === 'failed', fits = new Set<Part>()
  for (const g of [...groups.filter(alert), ...groups.filter(g => !alert(g) && pressed(g)), ...groups.filter(g => !alert(g) && !pressed(g))]) {
    for (const p of g.body) {
      if (p.fixed) continue
      const c = cost(p.item)
      if (used.host + c.host > HOST_MAX || used.engine + c.engine > ENGINE_MAX) break
      used = { host: used.host + c.host, engine: used.engine + c.engine }
      fits.add(p)
    }
  }
  const out: PaneItem[] = [head, ...ask]
  for (const g of groups) {
    out.push(g.head)
    let hidden = -1
    for (const p of g.body) {
      if (hidden >= 0 && p.item.kind !== 'session') { hidden += p.agents; continue }
      if (p.fixed || fits.has(p)) { out.push(p.item); continue }
      hidden = p.agents
    }
    if (hidden > 0) out.push({ kind: 'more', section: g.name, count: hidden, ...(pressed(g) ? { all: true as const } : {}) })
  }
  return out
}
