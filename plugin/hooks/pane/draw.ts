// The Agents pane as a plain RenderElement tree (design §8.2). Pure: no host imports.
import type { BgRow, Crew, CrewAgent, LoopPlan, Offer, Role, SessionStat, Ui } from '../../types'
import { image, type El } from '../draw'
import { CELL_PX, FONT, MONO, MOTION, SIZE, cssOf, svg } from '../tokens'
import { clip, clockOf, fit as fitText, fmtClock, fmtCost, fmtLeft, minutes, modelLabel, oneLine, textWidth, TIP_MAX, wrap as wrapText, xml } from '../text'
import { icon, PARTS_PAST, runBar, segBar, stepBlocks, stopSquare, type Seg } from '../icons'
import { crab } from '../crab'
import { alertsOf, helpersOf } from '../model'
import { paneLayout, type PaneItem } from './layout'
import { OFFER_NOTE } from '../setup'

export type { El }
// background: the rows to show, savvy's shells, monitors, crons and wakeups; hour12 and offsetMin: how their clock times read
// (absent: 24 h, UTC). savvyMissing: no savvy-progress to read, so the empty state says how to install it.
export type PaneView = { crew: Crew; ui: Ui; loops: LoopPlan; columns: number; now: number; session: SessionStat; still?: boolean; offer?: Offer | null; showCost?: boolean
  background?: BgRow[]; hour12?: boolean; offsetMin?: number; savvyMissing?: boolean }

// The row's four columns: crab 38, title and activity, the reading column (88px at most, see readEdge), the chevron.
const CRAB = 38, READ = 88, CHEV = 16, GAP = 10, PAD = 8, HELPER_CRAB = 50, INDENT = 14, READ_GAP = 6, TITLE_X = CRAB + GAP
const n = (v: number) => +v.toFixed(2)
const clean = (v: unknown, max: number) => clip(oneLine(v), max)
type Weight = 400 | 600 | 700
type Run = [text: string, cls: string, weight?: Weight]

const text = (x: number, y: number, cls: string, size: number, s: string, o: { weight?: Weight; anchor?: 'end' | 'middle'; family?: string } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" class="${cls}" font-size="${size}"${o.weight ? ` font-weight="${o.weight}"` : ''}${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.family ? ` font-family="${o.family}"` : ''}>${xml(s)}</text>`
const runsWidth = (rs: Run[], size: number) => rs.reduce((w, [s, , wt]) => w + textWidth(s, size, wt ?? 400), 0)
const MIN_CUT = 8   // a cut fragment shorter than this reads as noise, so it is dropped
const FEW_CHARS = 5   // what an alert row's why, a failed helper's reason or an ended title may give up to a model's full name
const short = (cut: string) => cut.endsWith('…') && [...cut.slice(0, -1).trim()].length < MIN_CUT
// The shared cuts, minus any fragment under MIN_CUT: a bare "…" is never drawn, the alt keeps the words.
const fit = (s: string, w: number, size: number, wt?: Weight) => { const cut = fitText(s, w, size, wt); return cut !== s && short(cut) ? '' : cut }
// A dropped line hands its ellipsis to the line before it, so a cut never reads as whole words.
const wrap = (s: string, w: number, size: number, lines: number, wt?: Weight) => {
  const out = wrapText(s, w, size, lines, wt), at = out.findIndex(short)
  if (at < 0) return out
  const kept = out.slice(0, at)
  while (kept.length) { const last = fit(`${kept.pop()}…`, w, size, wt); if (!short(last)) { kept.push(last); break } }
  return kept
}
// Coloured runs on one line, cut with an ellipsis where they pass `maxW`. A short cut fragment goes, with the ' · ' before it.
// A run ending in ' · ' (a note such as "3 failed tries · ") is never cut: it drops its separator first, then goes whole.
const runs = (x: number, y: number, size: number, rs: Run[], maxW: number, anchor?: 'end') => {
  let left = maxW
  const out: Run[] = []
  for (const [s, cls, wt] of rs) {
    const w = textWidth(s, size, wt ?? 400)
    if (w <= left) { out.push([s, cls, wt]); left -= w; continue }
    if (s.endsWith(' · ')) { const bare = s.slice(0, -3); if (textWidth(bare, size, wt ?? 400) <= left) out.push([bare, cls, wt]); break }
    const cut = fit(s, left, size, wt ?? 400)
    if (cut) out.push([cut, cls, wt])
    else { const last = out.pop(); if (last) out.push([last[0].replace(/ · $/, ''), last[1], last[2]]) }
    break
  }
  const spans = out.filter(([s]) => s).map(([s, cls, wt]) => `<tspan class="${cls}"${wt && wt !== 400 ? ` font-weight="${wt}"` : ''}>${xml(s)}</tspan>`).join('')
  return `<text x="${n(x)}" y="${n(y)}" font-size="${size}"${anchor ? ` text-anchor="${anchor}"` : ''}>${spans}</text>`
}
// A cut text's full words, as a tooltip: a <title>, which screen readers read too; the image stays unframed so it keeps its press.
const withTip = (tip: string, cut: boolean, g: string) => (cut ? `<g><title>${xml(clean(tip, TIP_MAX))}</title>${g}</g>` : g)
const textOf = (rs: Run[]) => rs.map(r => r[0]).join('')
const doc = (w: number, h: number, body: string, animated = false) =>
  svg(n(w), h, `<g style="font-family:${xml(FONT)};font-variant-numeric:tabular-nums">${body}</g>`, animated)
// A crab is a whole <svg> with its own style, nested after the outer style so its classes are not emitted twice.
const withCrab = (outer: string, crabSvg: string, x: number, y: number) => `${outer.slice(0, -6)}<g transform="translate(${n(x)} ${n(y)})">${crabSvg}</g></svg>`
const chevron = (x: number, y: number, size: 10 | 12, open: boolean) =>
  `<g transform="translate(${n(x)} ${n(y)})${open ? ` rotate(90 ${size / 2} ${size / 2})` : ''}">${icon('chev', size, 's-muted')}</g>`
const blockCount = (total: number) => Math.min(Math.max(0, total), 11)   // 11 blocks fill the 88px column
const blocksWidth = (total: number) => (blockCount(total) ? blockCount(total) * 8 - 2 : 0)
const blocks = (x: number, y: number, done: number, total: number, tone: Role | 'er') => {
  const k = blockCount(total), d = total > 0 ? Math.round((Math.min(done, total) * k) / total) : 0
  return k ? `<g transform="translate(${n(x - blocksWidth(total))} ${y})">${stepBlocks(d, k, tone)}</g>` : ''
}
// The done flag's wave is a one-shot the desktop replays whenever it redraws the image, so it waves only in the
// flagMs after the run ends and is drawn still from then on.
const flagStill = (a: CrewAgent, now: number, still: boolean) => still || a.endedAt === undefined || now - a.endedAt >= MOTION.flagMs
const elapsed = (a: CrewAgent, now: number) => fmtClock((a.endedAt ?? now) - a.startedAt)
const waiting = (a: CrewAgent, now: number) => minutes(now - (a.waitingSince ?? a.startedAt))
const reading = (a: CrewAgent, now: number): Run[] =>
  a.eta.kind === 'left' ? [[fmtLeft(a.eta.minutes).replace(/ left$/, ''), a.eta.slow ? 'warn' : 'fg', 600], [' left', 'muted']]
    : a.eta.kind === 'over' ? [['slower', 'warn', 600]] : [[elapsed(a, now), 'fg', 600], [' so far', 'muted']]
// The model, muted under the reading: its name where `room` holds it, else its one word, whole. Effort only when the run has one.
const MODEL_PX = 10
const effortOf = (a: CrewAgent) => clean(a.effort, 12)
// A `[1m]` id's window, unless the run reports a smaller one (a 400k window reads "400k", not "1M").
const windowOf = (a: CrewAgent) => { const w = modelLabel(a.model).window, max = a.contextMax ?? 0; return w && max > 0 && max < 1e6 ? `${Math.round(max / 1000)}k` : w }
const modelW = (a: CrewAgent) => textWidth(modelLabel(a.model).short, MODEL_PX)
// The name's width where the full column holds it, else the one word's: a name no column shows never moves the edge.
const modelFullW = (a: CrewAgent) => { const w = textWidth(modelLabel(a.model).name, MODEL_PX); return w + READ_GAP <= READ ? w : modelW(a) }
// One pane names a model one way: where any row cannot hold the name, every row of the pane reads its one word. A draw
// gathers the names some row could not hold (`missed`) and the names it drew whole; `short` holds the names to draw as one word.
type Names = { short: ReadonlySet<string>; missed: Set<string>; whole: Set<string> }
const namesOf = (short: ReadonlySet<string> = new Set()): Names => ({ short, missed: new Set(), whole: new Set() })
const modelText = (a: CrewAgent, room: number, names: Names) => {
  const m = modelLabel(a.model)
  if (textWidth(m.name, MODEL_PX) > room) { names.missed.add(m.name); return m.short }
  if (names.short.has(m.name)) return m.short
  names.whole.add(m.name)
  return m.name
}
// The model's room in a row: its column, or, where the model's own line holds no words (only a role tag, or nothing),
// all of that line right of `lineEnd`, less the gap a text keeps before the column. So a row with no activity or a
// one-line why never makes the name one word. Beside words the column holds: the measure runs short of bold glyphs.
const modelRoom = (col: number, rx: number, lineEnd: number | null) => Math.max(col - READ_GAP, lineEnd === null ? 0 : rx - lineEnd - GAP - READ_GAP)
const modelLine = (x: number, y: number, s: string) => (s ? text(x, y, 'muted', MODEL_PX, s, { anchor: 'end' }) : '')
const modelAlt = (a: CrewAgent) => {
  const m = modelLabel(a.model), e = effortOf(a), w = windowOf(a)
  return m.name ? `, ${m.name}${w ? `, ${w} window` : ''}${e ? `, ${e} effort` : ''}` : ''
}
// The activity's full words, and whether drawing `rs` in `maxW` cuts them.
const activityLine = (a: CrewAgent, now: number, rs: Run[], maxW: number, size: number) => {
  const tip = textOf(activityRuns(a, now, true))
  return { tip, cut: runsWidth(rs, size) > maxW || textOf(activityRuns(a, now)) !== tip }
}

// Where the reading column starts. Running rows and plain helpers share one edge per pane: the widest reading or model name
// in view plus READ_GAP, 88 at most. Where a title would cut under MIN_CUT there, the edge pulls in to keep MIN_CUT of it, down to the
// widest number-only reading ("~1m", "0:30") or model word; readings that no longer fit read only their number. Moving the edge with the
// width, never jumping, keeps every title growing as the pane widens. A title that still will not fit runs over its reading.
const rowRoom = (W: number, read: number) => W - CRAB - 3 * GAP - read - CHEV - PAD
const helperRoom = (W: number, depth: 1 | 2, read: number) => W - HELPER_CRAB - (depth - 1) * INDENT - PAD - CHEV - 3 * GAP - read
const shortReading = (a: CrewAgent, now: number): Run[] => reading(a, now).slice(0, 1)
// The width at which `s` shows whole or as a cut of at least MIN_CUT characters.
const keepWidth = (s: string, size: number, wt: Weight = 600) => {
  for (let k = MIN_CUT; k < [...s].length; k++) { const w = textWidth(`${s.slice(0, k)}…`, size, wt); if (fit(s, w, size, wt)) return w }
  return textWidth(s, size, wt)
}
type Plain = { a: CrewAgent; size: 12 | 13; room: (read: number) => number; dots: number }
const plainOf = (i: PaneItem, W: number): Plain | null =>
  i.kind === 'row' && i.agent.state !== 'need' && i.agent.state !== 'failed' ? { a: i.agent, size: 13, room: r => rowRoom(W, r), dots: blocksWidth(i.agent.stepTotal) }
    : i.kind === 'helper' && i.agent.state !== 'need' && i.agent.prop !== 'fail' ? { a: i.agent, size: 12, room: r => helperRoom(W, i.depth, r), dots: 0 } : null
const readEdge = (items: PaneItem[], W: number, now: number): number => {
  const plain = items.flatMap(i => plainOf(i, W) ?? [])
  if (!plain.length) return READ
  const widest = (of: (a: CrewAgent, now: number) => Run[], model: (a: CrewAgent) => number) =>
    Math.min(READ, Math.max(...plain.map(p => Math.max(p.dots, runsWidth(of(p.a, now), p.size), model(p.a)))) + READ_GAP)
  const keep = Math.min(...plain.map(p => p.room(0) - keepWidth(clean(p.a.title, 60), p.size)))
  return Math.min(widest(reading, modelFullW), Math.max(widest(shortReading, modelW), keep))
}
// A plain row at the shared edge: its title's room and the reading it shows (none when the title runs over it).
const plainRead = (a: CrewAgent, now: number, size: 12 | 13, room: (read: number) => number, edge: number) => {
  const at = room(edge), keep = keepWidth(clean(a.title, 60), size), full = reading(a, now)
  if (at >= keep) return { titleW: at, read: runsWidth(full, size) + READ_GAP <= edge ? full : shortReading(a, now) }
  return { titleW: Math.min(room(0), keep), read: [] as Run[] }
}
// An alert row sizes its own column: 88 where its title and the start of its why fit, else its words, else the age alone.
const alertColumn = (fits: (read: number) => boolean, cap: number, full: number, brief: number) => {
  const own = Math.min(cap, full + READ_GAP)
  return fits(cap) ? { read: cap, brief: false } : fits(own) ? { read: own, brief: false } : { read: Math.min(cap, brief + READ_GAP), brief: true }
}
// A why's first line beside the tag (`w1`), the rest on one line under it (`w2`), cut there.
const whyLines = (s: string, w1: number, w2: number): [string, string] => {
  const words = s.split(' ').filter(Boolean)
  let k = 0, first = ''
  for (let w = words[k]; w !== undefined && textWidth(first ? `${first} ${w}` : w, 12, 600) <= w1; w = words[++k]) first = first ? `${first} ${w}` : w
  // A first word too long for line 1 (a path, say) breaks where line 1 ends, so the why still fills both lines.
  const long = !first && words[0] ? [...words[0]] : []
  let c = 0
  while (c < long.length && textWidth(long.slice(0, c + 1).join(''), 12, 600) <= w1) c++
  if (c >= MIN_CUT) { first = long.slice(0, c).join(''); words[0] = long.slice(c).join('') }
  const rest = words.slice(k).join(' '), second = rest ? fit(rest, w2, 12, 600) : ''
  if (!rest || second) return [first, second]
  const handed = first && fit(`${first}…`, w1, 12, 600)   // the dropped line's ellipsis goes back to line 1
  return [short(handed) ? '' : handed, '']
}

const tagOf = (role: Role) => role.toUpperCase()
const tagWidth = (role: Role) => textWidth(tagOf(role), 10, 700) + tagOf(role).length * 0.6
const tag = (x: number, y: number, role: Role, cls: string) =>
  `<text x="${n(x)}" y="${n(y)}" class="${cls}" font-size="10" font-weight="700" letter-spacing=".6">${tagOf(role)}</text>`
// `full`: the words before any clip, for the tooltip.
const activityRuns = (a: CrewAgent, now: number, full = false): [...Run[], Run] => {
  const note: Run[] = a.struggling ? [[`${a.tries} failed tries · `, 'warn']] : a.eta.kind === 'over' || (a.eta.kind === 'left' && a.eta.slow) ? [['slower · ', 'warn']] : []
  const verb = clean(a.activity?.verb, full ? TIP_MAX : 24), target = clean(a.activity?.target, full ? TIP_MAX : 48) || (a.activity ? `${elapsed(a, now)} so far` : '')
  return [...note, ...(verb ? [[`${verb} `, 'fg'] as Run] : []), [target, 'muted']]
}

const STATE_WORD = { done: 'done', failed: 'failed', need: 'needs you', live: 'in progress', todo: 'not started' } as const
const head = (crew: Crew, W: number, cost: boolean): El => {
  // An ended run that failed is counted failed with the held ones, never done.
  const title = clean(crew.title, 60), c = { ...crew.counts, need: alertsOf(crew).need, failed: crew.counts.failed + crew.ended.filter(a => a.prop === 'fail').length }
  // Items are whole: a count with its word, the cost, the time left. A line never cuts one.
  const part = (count: number, label: string, cls: string): Run[] => [[String(count), cls, 600], [` ${label}`, cls]]
  const countItems: Run[][] = [...(c.need ? [part(c.need, 'needs you', 'er')] : []), ...(c.failed ? [part(c.failed, 'failed', 'er')] : []),
    part(c.running, 'running', 'fg'), part(c.done, 'done', 'fg')]
  const costItem: Run[] = [[fmtCost(crew.costUsd), 'muted']]
  const tailItems: Run[][] = [...(cost ? [costItem] : []), ...(crew.leftMin == null ? [] : [[[fmtLeft(crew.leftMin), 'muted'] as Run]])]
  const join = (items: Run[][]): Run[] => items.flatMap((it, i) => (i ? [[' · ', 'muted'] as Run, ...it] : it))
  const fits = (items: Run[][]) => runsWidth(join(items), 12) <= W
  // The longest run of leading items that fits, at least the first.
  const lead = (items: Run[][]) => { let k = 1; while (k < items.length && fits(items.slice(0, k + 1))) k++; return items.slice(0, k) }
  const counts = join(countItems), tail: Run[] = tailItems.flatMap(it => [[' · ', 'muted'] as Run, ...it])
  // A waiting helper needs you, so it gets a segment next to the top-level ones that do.
  const bar = [...crew.ended, ...crew.agents.filter(a => a.state === 'need'), ...crew.agents.flatMap(helpersOf).filter(h => h.state === 'need'), ...crew.agents.filter(a => a.state !== 'need')]
  const segs = bar.map((a): Seg => (a.state === 'ended' ? { state: a.prop === 'fail' ? 'failed' : 'done', fill: 1 }
    : { state: a.state === 'need' ? 'need' : a.state === 'failed' ? 'failed' : 'live', role: a.role, fill: Math.max(0.08, a.stepTotal ? a.stepDone / a.stepTotal : 0) }))
  // Past PARTS_PAST a segment each is a barcode: proportional runs by state, as the plan bar, each agent named in the alt and tooltip.
  const banded = segs.length > PARTS_PAST, k = (s: Seg['state']) => segs.filter(x => x.state === s).length
  const list = banded ? clip(bar.map((a, i) => `${clean(a.title, 60)} ${STATE_WORD[segs[i]!.state]}`).join(', '), 4000) : ''
  const drawn = banded ? `<g><title>${xml(list)}</title>${runBar([['ok', k('done')], ['er', k('failed')], ['er', k('need')], ['accent', k('live')]], W)}</g>` : segBar(segs, W, 'full')
  // A narrow pane puts the cost and the time left on a second line, after any count the first line had no room for. A line
  // that is still too wide drops whole items from its end, the cost before the time left. With nothing for a second line,
  // the counts keep one.
  const oneRow = !tailItems.length || fits([...countItems, ...tailItems])
  let first = oneRow ? [...countItems, ...tailItems] : lead(countItems), second = oneRow ? [] : [...countItems.slice(first.length), ...tailItems]
  if (!tailItems.length) first = lead(first)
  while (second.length > 1 && !fits(second)) second = second.includes(costItem) ? second.filter(it => it !== costItem) : second.slice(0, -1)
  const sum = runs(0, 52, 12, join(first), W) + (oneRow ? '' : runs(0, 68, 12, join(second), W))
  const h = oneRow ? 60 : 76
  const body = text(0, 14, 'fg', 13, fit(title, W, 13, 600), { weight: 600 }) + (segs.length ? `<g transform="translate(0 26)">${drawn}</g>` : '') + sum
  return image('head', { source: doc(W, h, body), alt: `${title}: ${[...counts, ...tail].map(r => r[0]).join('')}${list ? `. Agents: ${list}` : ''}`, width: n(W), height: h }, false)
}

const SECTION: Record<'need' | 'failed' | 'running' | 'background' | 'ended', [label: string, cls: string]> =
  { need: ['Needs you', 'er'], failed: ['Failed', 'er'], running: ['Running', 'muted'], background: ['Background', 'muted'], ended: ['Ended', 'muted'] }
const section = (item: Extract<PaneItem, { kind: 'section' }>, W: number): El => {
  const [label, cls] = SECTION[item.name], ended = item.name === 'ended'
  const rs: Run[] = [[label, cls, 600], ...(item.name === 'need' ? [] : [[` ${item.count}`, cls] as Run])]
  const body = (ended ? chevron(0, 13, 10, !item.shut) : '') + runs(ended ? 16 : 0, 22, 12, rs, W)
  // The Background header counts the active rows and names the failed apart, in er, as the panel does: "Background 4 · 1 failed".
  if (item.name === 'background') {
    const f = item.failed ?? 0, bg: Run[] = [[label, cls, 600], ...(item.count ? [[` ${item.count}`, cls] as Run] : []), ...(f ? [[` · ${f} failed`, 'er'] as Run] : [])]
    const said = [item.count ? `${item.count} running or waiting` : '', f ? `${f} failed` : ''].filter(Boolean).join(', ')
    return image('sec-background', { source: doc(W, 28, runs(0, 22, 12, bg, W)), alt: `${label}: ${said}`, width: n(W), height: 28 }, false)
  }
  const alt = rs.map(r => r[0]).join('') + (ended ? (item.shut ? ', folded' : ', open') : '')
  return image(ended ? 'ended' : `sec-${item.name}`, { source: doc(W, 28, body), alt, width: n(W), height: 28, ...(ended ? { press: 'ended' } : {}) }, false)
}

const ringArt = (W: number, h: number) =>
  `<style>.ring{opacity:0;animation:ring ${MOTION.beat} infinite}@keyframes ring{50%{opacity:1}}</style><rect x="1" y="1" width="${n(W - 2)}" height="${h - 2}" rx="7" fill="none" class="s-ring60 ring" stroke-width="2"/>`
// A needs-you row's still outline, under the beat's ring: in either theme, ringed or not, it sets the row apart from a
// failed one on the same tint.
const needOutline = (W: number, h: number) => `<rect x="1" y="1" width="${n(W - 2)}" height="${h - 2}" rx="7" fill="none" class="s-ring60" stroke-width="1.5"/>`
// A needs-you or failed row: one image, so the ring is one drawing with one clock.
const alertRow = (a: CrewAgent, ring: boolean, open: boolean, W: number, now: number, names: Names): El => {
  const need = a.state === 'need', h = SIZE.needRow, rx = W - PAD - CHEV - GAP, title = clean(a.title, 60), age = waiting(a, now), after = `after ${elapsed(a, now)}`
  const msg = clean(need ? a.question : a.reason, TIP_MAX) || (need ? 'needs you' : `failed after ${elapsed(a, now)}`)
  const tw = tagWidth(a.role), x = CRAB + GAP + tw + 4, room = (r: number) => rowRoom(W, r)
  // It fits where its title is whole and the first 2 × MIN_CUT characters of its why sit beside the tag.
  const titleW = textWidth(title, 13, 600), start = textWidth([...msg].slice(0, 2 * MIN_CUT).join(''), 12, 600)
  const dots = Math.max(blocksWidth(a.stepTotal), modelW(a)), failedW = textWidth('failed', 13, 600)
  const col = alertColumn(r => titleW <= room(r) && start <= room(r) - tw - 4, READ,
    Math.max(dots, need ? textWidth(`waiting ${age}`, 13, 600) : Math.max(failedW, textWidth(after, 12))), Math.max(dots, need ? textWidth(age, 13, 600) : failedW))
  // The model shares the why's second line, which gives way to the name up to the full reading column where it loses at most
  // FEW_CHARS to it; a one-line why leaves the model the whole line.
  const textW = room(col.read), w1 = textW - tw - 4, wrapped = whyLines(msg, w1, textW)
  const beside = (w: number) => whyLines(msg, w1, Math.min(textW, room(w + READ_GAP)))
  const gives = !!wrapped[1] && beside(textWidth(modelLabel(a.model).name, MODEL_PX)).join('').length >= wrapped.join('').length - FEW_CHARS
  const model = modelText(a, modelRoom(gives ? READ : col.read, rx, wrapped[1] ? null : CRAB + GAP), names)
  const lines = wrapped[1] ? beside(textWidth(model, MODEL_PX)) : wrapped
  const read = need
    ? text(rx, 24, 'er', 13, col.brief ? age : `waiting ${age}`, { weight: 600, anchor: 'end' }) + blocks(rx, 32, a.stepDone, a.stepTotal, 'er')
    : text(rx, 20, 'er', 13, 'failed', { weight: 600, anchor: 'end' }) + (col.brief ? '' : text(rx, 36, 'fg', 12, after, { anchor: 'end' })) + blocks(rx, 42, a.stepDone, a.stepTotal, 'er')
  const body = `<rect x="0" y="0" width="${n(W)}" height="${h}" rx="8" class="needTint"/>${need ? needOutline(W, h) : ''}${ring ? ringArt(W, h) : ''}`
    + text(CRAB + GAP, 19, 'fg', 13, fit(title, textW, 13, 600), { weight: 600 }) + tag(CRAB + GAP, 37, a.role, 'er')
    + withTip(msg, lines.filter(Boolean).join(' ') !== msg, lines.map((l, i) => (l ? text(i ? CRAB + GAP : x, 37 + i * 16, 'er', 12, l, { weight: 600 }) : '')).join('')) + read + chevron(W - PAD - 14, 25, 12, open)
    + modelLine(rx, need ? 52 : 58, model)
  const source = withCrab(doc(W, h, body, ring), crab({ role: a.role, prop: need ? 'wait' : 'fail', walk: false, size: 'M' }), 2, 17)
  const alt = `${title}${modelAlt(a)}${modelAlt(a) ? ',' : ''} ${need ? `needs you, waiting ${age}: ${msg}` : `failed ${after}: ${msg}`}`
  return image(`row-${a.id}`, { source, alt, width: n(W), height: h, press: `row:${a.id}`, hover: true }, ring)
}

// The main session waiting on you: a needs-you row titled "Claude", with no role tag and no press (there is no drawer and no
// agent to name). Its chevron slot stays empty, so its reading lines up with the rows below.
const sessionRow = (item: Extract<PaneItem, { kind: 'session' }>, W: number, now: number): El => {
  const h = SIZE.needRow, rx = W - PAD - CHEV - GAP, age = minutes(now - item.since), msg = clean(item.question, TIP_MAX) || 'needs you'
  const room = (r: number) => rowRoom(W, r)
  const titleW = textWidth('Claude', 13, 600), start = textWidth([...msg].slice(0, 2 * MIN_CUT).join(''), 12, 600)
  const col = alertColumn(r => titleW <= room(r) && start <= room(r), READ, textWidth(`waiting ${age}`, 13, 600), textWidth(age, 13, 600))
  const textW = room(col.read), lines = whyLines(msg, textW, textW)
  const body = `<rect x="0" y="0" width="${n(W)}" height="${h}" rx="8" class="needTint"/>${needOutline(W, h)}${item.ring ? ringArt(W, h) : ''}`
    + text(CRAB + GAP, 19, 'fg', 13, fit('Claude', textW, 13, 600), { weight: 600 })
    + withTip(msg, lines.filter(Boolean).join(' ') !== msg, lines.map((l, i) => (l ? text(CRAB + GAP, 37 + i * 16, 'er', 12, l, { weight: 600 }) : '')).join(''))
    + text(rx, 24, 'er', 13, col.brief ? age : `waiting ${age}`, { weight: 600, anchor: 'end' })
  const source = withCrab(doc(W, h, body, item.ring), crab({ role: 'explore', prop: 'wait', walk: false, size: 'M' }), 2, 17)
  return image('session', { source, alt: `Claude needs you, waiting ${age}: ${msg}. Answer in the prompt.`, width: n(W), height: h }, item.ring)
}

// The one-time setup row: the question as a plain image, then Yes and No of equal weight, each its own press, left-aligned.
// No is what declines: there is no "later". A button image is 30 tall: 6 px above its 24 px chip part it from the question.
const OFFER_H = 56, CHIP_W = { yes: 42, no: 38 } as const
const spacer: El = { type: 'Box', props: { flexGrow: 1 } }
const offerRow = (o: Offer, W: number): El => {
  const q = clean(o.question, 200), label = clean(o.label, 60), lines = wrap(q, W - 2 * PAD, 12, 2), note = OFFER_NOTE[o.key]
  const body = `<rect x="0" y="0" width="${n(W)}" height="${OFFER_H}" rx="8" class="wash"/>` + text(PAD, 15, 'muted', 11, `One-time setup${o.more ? ` · 1 of ${o.more + 1}` : ''}`)
    + withTip(q, lines.join(' ') !== q, lines.map((l, i) => text(PAD, 32 + i * 16, 'fg', 12, l)).join(''))
  const button = (which: 'yes' | 'no', word: string, value: string, tail = '') => {
    const w = CHIP_W[which], chip = `<rect x="0" y="6" width="${w}" height="24" rx="6" class="wash"/>` + text(w / 2, 22, 'fg', 12, word, { weight: 600, anchor: 'middle' })
    return image(`offer-${which}`, { source: doc(w, 30, chip), alt: `${word}: ${label} set to ${value}${tail}`, width: w, height: 30, press: `offer:${which}`, hover: true }, false)
  }
  return { type: 'Box', props: { flexDirection: 'column' }, children: [
    image('offer', { source: doc(W, OFFER_H, body), alt: `One-time setup: ${q}`, width: n(W), height: OFFER_H }, false),
    { type: 'Box', props: { flexDirection: 'row', gap: 1 }, children: [button('yes', 'Yes', o.yes, note ? `. ${note}` : ''), button('no', 'No', o.no), spacer] },
  ] }
}

const runningRow = (a: CrewAgent, walk: boolean, open: boolean, W: number, now: number, edge: number, still: boolean, names: Names): El => {
  const h = SIZE.row, BW = W - CRAB, textW = rowRoom(W, edge), rx = BW - PAD - CHEV - GAP, tw = tagWidth(a.role), { titleW, read } = plainRead(a, now, 13, r => rowRoom(W, r), edge)
  const crabSvg = withCrab(svg(CRAB, h, ''), crab({ role: a.role, prop: a.prop, walk, size: 'M', still: flagStill(a, now, still) }), 2, 10)
  // A note ("3 failed tries", "slower") that will not fit beside the tag takes the tag's slot; the crab still shows the role.
  const act = activityRuns(a, now), [note] = act, noTag = note[1] === 'warn' && textWidth(note[0].replace(/ · $/, ''), 12) > textW - tw - 4
  const ax = noTag ? GAP : GAP + tw + 4, aw = textW - (ax - GAP), { tip, cut } = activityLine(a, now, act, aw, 12)
  const lineEnd = runsWidth(act, 12) > 0 ? null : noTag ? GAP : GAP + tw
  const body = text(GAP, 20, 'fg', 13, fit(clean(a.title, 60), titleW, 13, 600), { weight: 600 }) + (noTag ? '' : tag(GAP, 38, a.role, `roleText-${a.role}`))
    + withTip(tip, cut, runs(ax, 38, 12, act, aw)) + runs(rx, 20, 13, read, edge, 'end')
    + blocks(rx, 28, a.stepDone, a.stepTotal, a.role) + chevron(BW - PAD - 14, 18, 12, open) + modelLine(rx, 44, modelText(a, modelRoom(edge, rx, lineEnd), names))
  const press = `row:${a.id}`
  return { type: 'Box', props: { flexDirection: 'row' }, children: [
    image(`crab-${a.id}`, { source: crabSvg, alt: `${a.role} crab`, width: CRAB, height: h, press }, walk),
    image(`row-${a.id}`, { source: doc(BW, h, body), alt: `${clean(a.title, 60)}${modelAlt(a)}, ${textOf(reading(a, now))}${cut ? `: ${clean(tip, TIP_MAX)}` : ''}`, width: n(BW), height: h, press, hover: true }, false),
  ] }
}

// The error line in lines of at most `per` characters: broken at a space from halfway along, else after the last ':' '/'
// '.' ',' ';' '=' or '-' in reach that comes after the space (never one that opens the line), else at the space, so a
// number or a path splits only where it must; a token longer than a line breaks anywhere.
export const monoLines = (s: string, per: number): string[] => {
  const out: string[] = []
  let rest = s
  while (rest.length > per) {
    const sp = rest.slice(0, per + 1).lastIndexOf(' '), pu = Math.max(...[...':/.,;=-'].map(c => rest.slice(0, per).lastIndexOf(c)))
    if (sp > 0 && (sp >= per / 2 || pu < sp)) { out.push(rest.slice(0, sp)); rest = rest.slice(sp + 1); continue }
    const cut = pu > 0 ? pu + 1 : per
    out.push(rest.slice(0, cut)); rest = rest.slice(cut)
  }
  return [...out, rest]
}

const drawer = (a: CrewAgent, W: number, now: number, still: boolean, cost: boolean): El => {
  const hs = helpersOf(a)   // nested helpers too: 'with helpers' is the whole subtree's cost
  const x = CRAB + GAP + 12, textW = W - x - GAP - 38 - PAD, failed = a.prop === 'fail'
  // A line under a second old plays the one-shot: it fades in from the right while the older lines slide down by its height.
  // Not a tool line: those come every few seconds, and the one-shot is sized for the occasional step.
  const top0 = a.log[0], fresh = !still && top0 !== undefined && top0.kind !== 'tool' && now - top0.at < 1000
  // A failed run's failure is its newest line that is not tool use: a tool line logged after it is drawn plain.
  const errAt = failed ? a.log.findIndex(l => l.kind !== 'tool') : -1
  let y = 6, body = '', row = 0
  a.log.slice(0, 30).forEach((l, i) => {
    const top = y, cls = i === errAt ? 'er' : i === 0 ? 'fg' : 'muted', lines = wrap(clean(l.text, 120), textW, 12, 2, cls === 'er' ? 600 : 400)
    let entry = lines.map((s, k) => text(x, y + 13 + k * 17, cls, 12, s, cls === 'er' ? { weight: 600 } : {})).join('') + text(W - PAD, y + 13, 'muted', 11, minutes(now - l.at), { anchor: 'end' })
    y += lines.length * 17 + 6
    const err = i === errAt ? clean(a.errorLine, 200) : ''
    if (err) {
      const per = Math.max(8, Math.floor((W - x - PAD - 16) / 6.6)), chunks = monoLines(err, per)
      entry += `<rect x="${n(x)}" y="${y}" width="${n(W - x - PAD)}" height="${chunks.length * 15 + 8}" rx="6" class="wash"/>`
        + chunks.map((c, k) => text(x + 8, y + 15 + k * 15, 'fg', 11, c, { family: MONO })).join('')
      y += chunks.length * 15 + 14
    }
    if (i === 0) row = y - top
    body += fresh ? `<g class="${i ? 'old' : 'nw'}">${entry}</g>` : entry
  })
  const foot: [string, string][] = [['steps', `${a.stepDone}/${a.stepTotal}`], ...(a.tries ? [['tries', String(a.tries)] as [string, string]] : []),
    ['context', `${a.contextPct}%${windowOf(a) ? ` of ${windowOf(a)}` : ''}`], ...(cost ? [['cost', fmtCost(a.costUsd)] as [string, string]] : []),
    ...(cost && hs.length ? [['with helpers', fmtCost(hs.reduce((s, h) => s + h.costUsd, a.costUsd))] as [string, string]] : []), ...(failed ? [['ran', elapsed(a, now)] as [string, string]] : []),
    ...(a.usuallyMin == null ? [] : [['usually', a.usuallyMin < 1 ? '<1m' : `${a.usuallyMin}m`] as [string, string]])]
  body += `<rect x="${n(x)}" y="${y}" width="${n(W - x - PAD)}" height="1" class="track"/>`
  // Whole items per line; "usually" goes first, when it alone would take another line.
  const place = (items: [string, string][]) => {
    let fx = x, line = 0
    const at = items.map(([label, value]) => {
      const rs: Run[] = [[`${label} `, 'muted'], [value, 'fg', 600]], w = runsWidth(rs, 11)
      if (fx > x && fx + w > W - PAD) { fx = x; line += 1 }
      const p = { rs, fx, line }
      fx += w + 12
      return p
    })
    return { at, lines: line + 1 }
  }
  const full = place(foot), short = place(foot.filter(([label]) => label !== 'usually')), placed = full.lines > short.lines ? short : full
  // The model's own line above the counters, whole items wrapped like them.
  const name = modelLabel(a.model).name, effort = effortOf(a)
  if (name) {
    const id = place([['model', name], ...(effort ? [['effort', effort] as [string, string]] : [])])
    for (const q of id.at) body += runs(q.fx, y + 16 + q.line * 15, 11, q.rs, W - PAD - q.fx)
    y += id.lines * 15
  }
  y += 16
  for (const p of placed.at) body += runs(p.fx, y + p.line * 15, 11, p.rs, W - PAD - p.fx)
  y += (placed.lines - 1) * 15
  const h = y + 8, line = `<rect x="${CRAB + GAP}" y="2" width="1.5" height="${h - 4}" class="track"/>`
  const ease = `${MOTION.revealMs}ms ${MOTION.curve}`
  // The reduced-motion rule comes last, after the one-shot it turns off.
  const oneShot = fresh ? `<style>.nw{animation:in ${ease} 100ms both}.old{animation:dn ${ease} both}@keyframes in{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}@keyframes dn{from{transform:translateY(-${n(row)}px)}to{transform:none}}</style>${cssOf([], true)}` : ''
  return image(`drawer-${a.id}`, { source: doc(W, h, `${oneShot}${line}${body}`), alt: `${clean(a.title, 60)} log${modelAlt(a)}`, width: n(W), height: h }, false)
}

const helper = (a: CrewAgent, walk: boolean, depth: 1 | 2, W: number, now: number, edge: number, still: boolean, names: Names): El => {
  const h = SIZE.helperRow, failed = a.prop === 'fail', need = a.state === 'need', alert = failed || need, indent = (depth - 1) * INDENT, cw = HELPER_CRAB + indent
  const title = clean(a.title, 60), age = waiting(a, now), failedW = textWidth('failed', 12, 600)
  const msg = alert ? clean(need ? a.question : a.reason, TIP_MAX) || (need ? 'needs you' : 'failed') : ''
  // A question keeps at least half the text width, so a long title cannot push it out; any other helper keeps its title whole.
  const titleRoom = (textW: number) => (need ? Math.max(textW / 2, textW - runsWidth([[` ${msg}`, '', 600]], 12)) : textW)
  // A failed helper's own column opens to the model's full name where the pane draws it whole and its reason loses at most
  // FEW_CHARS to it; a waiting one's never costs its question.
  const mw = modelW(a), titleFits = (r: number) => textWidth(title, 12, 600) <= helperRoom(W, depth, r)
  const colAt = (nameW: number) => {
    const full = need ? Math.max(mw, textWidth(`waiting ${age}`, 12, 600)) : Math.max(nameW, failedW), own = Math.min(READ, full + READ_GAP)
    return { own, col: alertColumn(titleFits, own, full, Math.max(mw, need ? textWidth(age, 12, 600) : failedW)) }
  }
  // The reason's characters drawn at a column: whole beside the title, else cut on its own line.
  const reasonAt = (read: number) => {
    const w = helperRoom(W, depth, read), whole = runsWidth([[fit(title, w, 12, 600), '', 600], [' ', ''], [msg, '', 600]], 12) <= w
    return whole ? [...msg].length : [...fit(msg, w, 12, 600).replace(/…$/, '')].length
  }
  const fullW = names.short.has(modelLabel(a.model).name) ? mw : modelFullW(a), wide = colAt(fullW), narrow = colAt(mw)
  const { own, col: alertCol } = failed && reasonAt(wide.col.read) >= reasonAt(narrow.col.read) - FEW_CHARS ? wide : narrow
  const col = alert ? alertCol : { read: edge, brief: false }
  const plain = alert ? null : plainRead(a, now, 12, r => helperRoom(W, depth, r), edge)
  const BW = W - cw, rx = BW - PAD - CHEV - GAP, textW = plain ? plain.titleW : helperRoom(W, depth, col.read)
  // The tint spans both images; each runs 8px past the seam, clipped there, so the band reads as one.
  const tint = (x: number, w: number) => (alert ? `<rect x="${x}" y="0" width="${n(w)}" height="${h}" rx="8" class="needTint"/>` : '')
  // A nested helper keeps its parent's tree line and reaches its indented crab with a longer branch.
  const tree = `${tint(20 + indent, HELPER_CRAB - 12)}<rect x="12" y="0" width="1.5" height="${h}" class="track"/><rect x="12" y="15.25" width="${9 + indent}" height="1.5" class="track"/>`
  const crabSvg = withCrab(svg(cw, h, tree), crab({ role: a.role, prop: a.prop, walk, size: 'S', still: flagStill(a, now, still) }), 23.25 + indent, 5.5)
  const read: Run[] = need ? [[col.brief ? age : `waiting ${age}`, 'er', 600]] : failed ? [['failed', 'er', 600]] : plain!.read
  // Laid out at the words' column, so the age-only step widens the question, not the title; never under MIN_CUT of it.
  const titleW = need ? Math.max(titleRoom(helperRoom(W, depth, own)), Math.min(keepWidth(title, 12), textW)) : textW
  let what: string, tip = msg, cut: boolean
  if (need) {
    // The question follows the title and wraps to a second line, cut there with an ellipsis.
    const ft = fit(title, titleW, 12, 600), t = ft ? `${ft} ` : '', lines = wrap(t + msg, textW, 12, 2, 600), [first = '', second] = lines, y0 = second ? 13 : 20
    cut = lines.join(' ') !== t + msg
    what = `<text x="${GAP}" y="${y0}" font-size="12" font-weight="600"><tspan class="fg">${xml(t)}</tspan><tspan class="er">${xml(first.slice(t.length))}</tspan></text>`
      + (second ? text(GAP, y0 + 14, 'er', 12, second, { weight: 600 }) : '')
  } else {
    const t: Run = [fit(title, titleW, 12, 600), 'fg', 600]
    const rs: Run[] = [[' ', 'muted'], ...(failed ? [[msg, 'er', 600] as Run] : activityRuns(a, now).map(([s, k]): Run => [s, k === 'fg' ? 'muted' : k]))]
    if (failed && runsWidth([t, ...rs], 12) > textW) {
      // A failed helper's reason shows only whole beside its title; when tight it wraps to a second line, cut there with an ellipsis.
      const reason = fit(msg, textW, 12, 600)
      cut = reason !== msg
      what = text(GAP, 13, 'fg', 12, t[0], { weight: 600 }) + text(GAP, 27, 'er', 12, reason, { weight: 600 })
    } else {
      if (failed) cut = false
      else ({ tip, cut } = activityLine(a, now, [t, ...rs], textW, 12))
      what = runs(GAP, 20, 12, [t, ...rs], textW)
    }
  }
  what = withTip(tip, cut, what)
  // The reading over the model; "waiting 120m" may run into the gap before the column, never into the text.
  const body = tint(-8, BW + 8) + what + runs(rx, 14, 12, read, need ? READ : col.read, 'end')
    + modelLine(rx, 27, modelText(a, (alert ? col.read : edge) - READ_GAP, names))
  const alt = `${title}${modelAlt(a)}, ${need ? `waiting ${age}` : alert ? textOf(read) : textOf(reading(a, now))}${alert ? `: ${msg}` : cut ? `: ${clean(tip, TIP_MAX)}` : ''}`
  return { type: 'Box', props: { flexDirection: 'row' }, children: [
    image(`crab-${a.id}`, { source: crabSvg, alt: `${a.role} crab`, width: cw, height: h }, walk),
    // A helper that waits on you is pressed to answer it: `ask:` puts it in the prompt. Helpers have no drawer.
    image(`helper-${a.id}`, { source: doc(BW, h, body), alt, width: n(BW), height: h, ...(need ? { press: `ask:${a.id}`, hover: true } : {}) }, false),
  ] }
}

const kids = (item: Extract<PaneItem, { kind: 'kids' }>, W: number, cost: boolean): El => {
  // The cost goes last, so a narrow pane cuts it before an alert.
  const rs: Run[] = [[`${item.count} helpers`, 'muted'], ...(item.need ? [[` · ${item.need} needs you`, 'er'] as Run] : []), ...(item.failed ? [[` · ${item.failed} failed`, 'er'] as Run] : []), ...(cost ? [[` · ${fmtCost(item.costUsd)}`, 'muted'] as Run] : [])]
  // 24 tall for the hit target; the drawing keeps its 22 px place and the 2 px under it are transparent.
  const body = chevron(CRAB + GAP, 6, 10, !item.shut) + runs(CRAB + GAP + 16, 15, 11, rs, W - CRAB - GAP - 16)
  return image(`kids-${item.parentId}`, { source: doc(W, 24, body), alt: rs.map(r => r[0]).join('') + (item.shut ? ', folded' : ', open'), width: n(W), height: 24, press: `kids:${item.parentId}` }, false)
}

const endedRow = (a: CrewAgent, W: number, now: number, still: boolean, names: Names): El => {
  const h = SIZE.endedRow, failed = a.prop === 'fail', status = failed ? `failed after ${elapsed(a, now)}` : elapsed(a, now), cls = failed ? 'er' : 'okText'
  // The model under the status takes the room the title leaves, else its one word; the title gives way to whichever is
  // wider. The full reading column is its room too where the name costs the title at most FEW_CHARS more than the word.
  const sw = textWidth(status, 12), ix = W - PAD - sw - 14, words = clean(a.title, 60)
  const titleAt = (w: number) => fit(words, W - PAD - Math.max(sw + 14, w) - CRAB - GAP, 12), kept = (s: string) => [...s.replace(/…$/, '')].length
  const cheap = kept(titleAt(textWidth(modelLabel(a.model).name, MODEL_PX))) >= kept(titleAt(modelW(a))) - FEW_CHARS
  const free = W - PAD - CRAB - textWidth(fit(words, ix - CRAB - GAP, 12), 12) - GAP, model = modelText(a, Math.max(sw + 14, free, cheap ? READ - READ_GAP : 0), names)
  const title = titleAt(model ? textWidth(model, MODEL_PX) : 0)
  const body = text(CRAB, 19, 'muted', 12, title) + `<g transform="translate(${n(ix)} 4)">${icon(failed ? 'cross' : 'check', 10, `s-${cls}`)}</g>` + text(W - PAD, 13, cls, 12, status, { anchor: 'end' })
    + modelLine(W - PAD, 26, model)
  const source = withCrab(doc(W, h, body), crab({ role: a.role, prop: failed ? 'fail' : 'done', walk: false, size: 'S', still: flagStill(a, now, still) }), 1.25, 4.5)
  return image(`ended-${a.id}`, { source, alt: `${title} ${status}${modelAlt(a)}`, width: n(W), height: h, press: `row:${a.id}`, hover: true }, false)
}

// A background row: its kind's icon in the crab slot, the title on the agents' title x, a two-line reading on the agents'
// reading edge, W - 34. Running work reads back ("12m", "since 14:20"), waiting work forward ("in 7m", "at 14:39"), a
// cron with no time its short schedule. Every row is a row Box: the row, a plain image, and a slot image right of it; an active
// row's slot is its Stop, a failed row's (on the needs-you tint, with a cross and "failed") ends the tint. Still.
// The slot is the PAD and chevron column plus 4 px, so the 20 px Stop box centres on the chevron's centre, W - 16.
const BG_STOP = PAD + CHEV + 4
type Clock = { hour12: boolean; offsetMin: number }
const UTC24: Clock = { hour12: false, offsetMin: 0 }
// A cron's schedule in the words that fit the reading column; savvy's longer wording stays in the alt and the tooltip.
export const shortSchedule = (s: string): string => {
  const t = s.trim().toLowerCase(), every = /^every (\d+) (minute|hour)s?$/.exec(t)
  return every ? `every ${every[1]}${(every[2] ?? '').charAt(0)}` : t === 'every hour' || t === 'hourly' ? 'hourly' : t === 'every day' || t === 'daily' ? 'daily' : s
}
// The share of a wakeup's wait used, 0 to 1; a share that is not a number counts as full.
export const trackShare = (now: number, from: number, to: number): number => {
  const v = (now - from) / (to - from)
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1
}
// The two lines, what the alt says after the kind, and the schedule's whole wording when a line shortens it.
const bgReading = (r: BgRow, now: number, c: Clock): { l1: string; l2: string; said: string; tip: string } => {
  const at = (ms: number) => clockOf(ms, c.hour12, c.offsetMin), sched = r.schedule ? shortSchedule(r.schedule) : ''
  const tip = r.schedule && sched !== r.schedule ? r.schedule : ''
  if (r.state === 'running') { const m = minutes(now - r.startedAt), t = at(r.startedAt); return { l1: m, l2: t && `since ${t}`, said: `running ${m}${t && `, since ${t}`}`, tip: '' } }
  if (r.state === 'failed') { const m = minutes((r.endedAt ?? now) - r.startedAt); return { l1: 'failed', l2: `after ${m}`, said: `failed after ${m}`, tip: '' } }
  if (r.nextAt === undefined) return { l1: sched, l2: '', said: r.schedule ?? 'scheduled', tip }
  // A countdown ceils, as savvy's does, so it never reads "in 0m".
  const ms = r.nextAt - now, l1 = ms <= 0 ? 'due' : `in ${Math.ceil(ms / 60_000)}m`, t = at(r.nextAt)
  const l2 = r.kind === 'cron' && sched ? sched : t && `at ${t}`
  return { l1, l2, said: `${l1}${r.kind === 'cron' && r.schedule ? `, ${r.schedule}` : t && `, at ${t}`}`, tip: r.kind === 'cron' ? tip : '' }
}
const bgRow = (r: BgRow, W: number, now: number, rule: boolean, c: Clock): El => {
  const failed = r.state === 'failed', h = SIZE.endedRow, rx = W - PAD - CHEV - GAP, keep = keepWidth(r.title, 12, 400), wt: Weight = failed ? 600 : 400
  const said = bgReading(r, now, c)
  const room = (w: number) => rx - w - GAP - TITLE_X
  // A schedule wider than the reading column, short form and all, or that leaves the title under MIN_CUT, goes to the alt and
  // the tooltip only: the reading shows the kind word.
  const brief = r.state === 'scheduled' && r.nextAt === undefined && (!said.l1 || textWidth(said.l1, 12) > READ || room(textWidth(said.l1, 12)) < keep)
  const l1 = brief ? r.kind : said.l1, tip = brief ? r.schedule ?? '' : said.tip
  // Sized against the wider line; narrow, line 2 drops first, then line 1, and the title runs over the reading (never under MIN_CUT).
  const w1 = textWidth(l1, 12, wt), w2 = said.l2 ? textWidth(said.l2, MODEL_PX) : 0
  const both = !!said.l2 && room(Math.max(w1, w2)) >= keep, one = room(w1) >= keep
  const readW = both ? Math.max(w1, w2) : w1, titleW = one ? room(readW) : Math.min(rx - TITLE_X, keep), title = fit(r.title, titleW, 12)
  // An empty text has no tip: its title is the kind word, whole.
  const cut = !!r.tip && title !== r.tip
  const lead = `<g transform="translate(13 9)">${icon(failed ? 'cross' : r.kind, 12, failed ? 's-er' : 's-muted')}</g>`
  // A lone line sits on the title's baseline, centred in the row.
  const reading = !one ? '' : withTip(tip, !!tip, text(rx, both ? 13 : 19, failed ? 'er' : 'fg', 12, l1, { anchor: 'end', ...(failed ? { weight: 600 as const } : {}) })
    + (both ? text(rx, 26, 'muted', MODEL_PX, said.l2, { anchor: 'end' }) : ''))
  // A wakeup's countdown: a still 2 px track under the title to the reading's left edge, filled in muted by the wait used.
  const track = one && r.kind === 'wakeup' && r.nextAt !== undefined && r.nextAt > r.startedAt
    ? `<rect x="${TITLE_X}" y="24" width="${n(titleW)}" height="2" rx="1" class="track"/><rect x="${TITLE_X}" y="24" width="${n(titleW * trackShare(now, r.startedAt, r.nextAt))}" height="2" rx="1" class="muted"/>` : ''
  const BW = W - BG_STOP, hair = (w: number) => (rule ? `<rect x="0" y="0" width="${n(w)}" height="1" class="track"/>` : '')
  // A failed row's tint spans both images: each runs 8 px past the seam, clipped there, so the row reads as one.
  const tint = `<rect x="0" y="0" width="${n(BW + 8)}" height="${h}" rx="8" class="needTint"/>`
  const body = (failed ? tint : hair(BW)) + lead + withTip(r.tip, cut, text(TITLE_X, 19, 'fg', 12, title)) + track + reading
  const row = image(`bg-${r.h}`, { source: doc(BW, h, body), alt: `${r.title}, ${r.kind}, ${said.said}${cut ? `: ${r.tip}` : ''}`, width: n(BW), height: h }, false)
  if (failed) return { type: 'Box', props: { flexDirection: 'row' }, children: [row,
    image(`slot-${r.h}`, { source: doc(BG_STOP, h, `<rect x="-8" y="0" width="${BG_STOP + 8}" height="${h}" rx="8" class="needTint"/>`), alt: 'Failed, no Stop', width: BG_STOP, height: h }, false)] }
  // A button: a 20 px wash box, radius 6, the filled square at its centre, at the chevron's centre; the press is the whole slot.
  const stop = image(`stop-${r.h}`, { source: doc(BG_STOP, h, `${hair(BG_STOP)}<rect x="2" y="5" width="20" height="20" rx="6" class="wash"/><g transform="translate(6 9)">${stopSquare('muted')}</g>`),
    alt: `Stop ${r.title}`, width: BG_STOP, height: h, press: `stop:${r.h}`, hover: true }, false)
  return { type: 'Box', props: { flexDirection: 'row' }, children: [row, stop] }
}

// What the empty state says to run without savvy-progress: savvy alone, since installing clawpit again from claude-kit would
// enable a second clawpit beside clawpit@clawpit.
export const INSTALL_SAVVY = '/plugin install savvy-progress --marketplace nycom/claude-kit'

const drawItem = (item: PaneItem, W: number, now: number, still: boolean, edge = READ, cost = true, clock = UTC24, savvyMissing = false, names = namesOf()): El => {
  switch (item.kind) {
    case 'head': return head(item.crew, W, cost)
    case 'section': return section(item, W)
    case 'row': return item.agent.state === 'need' || item.agent.state === 'failed' ? alertRow(item.agent, item.ring, item.open, W, now, names) : runningRow(item.agent, item.walk, item.open, W, now, edge, still, names)
    case 'session': return sessionRow(item, W, now)
    case 'offer': return offerRow(item.offer, W)
    case 'drawer': return drawer(item.agent, W, now, still, cost)
    case 'helper': return helper(item.agent, item.walk, item.depth, W, now, edge, still, names)
    case 'kids': return kids(item, W, cost)
    case 'ended': return endedRow(item.agent, W, now, still, names)
    case 'bg': return bgRow(item.row, W, now, !!item.rule, clock)
    // A press lays the section out first, so its rows show and the other sections give way; pressed, the line says the
    // pane's bounds still cut it. 24 tall for the hit target, the words where the 22 px line had them.
    case 'more': {
      const what = `${item.count} more ${item.section === 'background' ? 'background task' : 'agent'}${item.count === 1 ? '' : 's'}`
      return image(`more-${item.section}`, { source: doc(W, 24, text(CRAB + GAP, 15, 'muted', 12, `+${item.count} more${item.all ? ', too many to show' : ''}`)), width: n(W), height: 24,
        ...(item.all ? { alt: `${what}, more than the pane can draw` } : { alt: `${what}. Shows them`, press: `more:${item.section}`, hover: true }) }, false)
    }
    case 'empty': {
      const [cw, ch] = SIZE.crab.L, x = (W - cw) / 2
      // The command goes to two lines, at its option, where the body is too narrow (6.7 px a character, as the drawer's error line).
      const cmd = !savvyMissing ? [] : INSTALL_SAVVY.length * 6.7 <= W ? [INSTALL_SAVVY] : INSTALL_SAVVY.split(/ (?=--)/)
      const hint = savvyMissing ? 'savvy-progress is not installed' : 'Agents you start show up here', h = 104 + cmd.length * 16
      const say = text(W / 2, 76, 'fg', 13, 'No agents yet', { anchor: 'middle' }) + text(W / 2, 94, 'muted', 12, hint, { anchor: 'middle' })
        + cmd.map((c, k) => text(W / 2, 112 + k * 16, 'fg', 11, c, { anchor: 'middle', family: MONO })).join('')
      return image('empty', { source: withCrab(doc(W, h, say), crab({ role: 'explore', prop: 'none', walk: false, size: 'L' }), x, 52 - ch),
        alt: `No agents yet. ${hint}${cmd.length ? `: ${INSTALL_SAVVY}` : ''}`, width: n(W), height: h }, false)
    }
  }
}

// What the engine's text budget counts (savvy-progress's engineChars): a Client's props, an Svg's alt, keys, labels, strings.
const engineChars = (e: El | string): number => typeof e === 'string' ? e.length
  : e.type === 'Client' ? JSON.stringify(e.props ?? null).length : e.type === 'Svg' ? String(e.props?.alt ?? '').length
  : String(e.props?.key ?? '').length + String(e.props?.label ?? '').length + (e.children ?? []).reduce((s: number, c) => s + engineChars(c), 0)

// shortcut: measured at a reference width and clock, so wraps and ages may differ by a few characters from the drawn pane; the bounds keep a wide margin.
// An odd column count, so the reference draws the fractional pixels an odd-width pane does (W = columns × 8.5).
const COST_COLUMNS = 63
export const itemCost = (item: PaneItem): { host: number; engine: number } => {
  const el = drawItem(item, COST_COLUMNS * CELL_PX, 0, false)
  return { host: JSON.stringify(el).length, engine: engineChars(el) }
}

// The costs view: a back row, then the session total and the last turns' costs, newest first. Finished figures are exact.
// A turn with no cost reading (a null entry) keeps its number and draws no row.
const usd = (v: number) => fmtCost(v).replace('≈', '')
const costsView = (s: SessionStat, W: number): El[] => {
  const back = `<g transform="translate(0 9) rotate(180 5 5)">${icon('chev', 10, 's-muted')}</g>` + runs(16, 18, 12, [['Agents', 'muted']], W - 16)
  const list = (s.turnCosts ?? []).map((c, i, all) => ({ turn: s.turns - (all.length - 1 - i), c }))
    .filter((r): r is { turn: number; c: number } => r.c !== null).reverse()
  const sum: Run[] = s.costUsd === null ? [['no reading yet', 'muted']] : [[usd(s.costUsd), 'fg', 600], [` · ${s.turns} turn${s.turns === 1 ? '' : 's'}`, 'muted']]
  // Under a section header, each amount right-aligns where the rows' reading column ends; only the total is bold.
  const rx = W - PAD - CHEV - GAP, header = text(0, 62, 'muted', 12, `Last ${list.length} turn${list.length === 1 ? '' : 's'}`, { weight: 600 })
  const rows = list.length ? header + list.map((r, i) => text(0, 84 + i * 20, 'muted', 12, `turn ${r.turn}`) + text(rx, 84 + i * 20, 'fg', 12, usd(r.c), { anchor: 'end' })).join('') : text(0, 62, 'muted', 12, 'No turns yet')
  const h = list.length ? 72 + list.length * 20 : 70
  const alt = `Session cost ${textOf(sum).replace(' · ', ', ')}${list.length ? `: ${list.map(r => `turn ${r.turn} ${usd(r.c)}`).join(', ')}` : ', no turns yet'}`
  return [
    image('back', { source: doc(W, 28, back), alt: 'Back to the agents', width: n(W), height: 28, press: 'crew', hover: true }, false),
    image('costs', { source: doc(W, h, text(0, 14, 'fg', 13, 'Session cost', { weight: 600 }) + runs(0, 34, 12, sum, W) + rows), alt, width: n(W), height: h }, false),
  ]
}

export const paneTree = (v: PaneView): El => {
  const W = v.columns * CELL_PX
  if (v.ui.view === 'costs') return { type: 'Box', props: { key: 'clawpit-pane', flexDirection: 'column' }, children: costsView(v.session, W) }
  const items = paneLayout(v.crew, v.ui, v.loops, itemCost, v.offer, v.background), edge = readEdge(items, W, v.now)
  const clock: Clock = { hour12: !!v.hour12, offsetMin: Number.isFinite(v.offsetMin) ? v.offsetMin! : 0 }
  const draw = (names: Names) => items.map(i => drawItem(i, W, v.now, !!v.still, edge, v.showCost !== false, clock, v.savvyMissing, names))
  // Drawn again, those names as one word throughout, only where one row could not hold a name another drew whole.
  const names = namesOf(), first = draw(names), mixed = [...names.missed].some(m => names.whole.has(m))
  return { type: 'Box', props: { key: 'clawpit-pane', flexDirection: 'column' }, children: mixed ? draw(namesOf(names.missed)) : first }
}

// The measuring bench: `count` walking M crabs, past the loop budget. Eased keeps the walk's size and keyframes on an
// every-frame timing: the one place an eased loop is drawn.
export const benchTree = (count: number, eased: boolean): El => {
  const walk = crab({ role: 'explore', prop: 'none', walk: true, size: 'M' }), [w, h] = SIZE.crab.M
  const source = eased ? walk.replaceAll(MOTION.walk, '.5s ease-in-out') : walk
  return { type: 'Box', props: { key: 'clawpit-pane', flexDirection: 'column' },
    children: Array.from({ length: count }, (_, i) => image(`bench-${i}`, { source, alt: 'bench crab', width: w, height: h }, true)) }
}
