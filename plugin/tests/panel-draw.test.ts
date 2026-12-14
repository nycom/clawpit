import { test, expect } from 'claude-code/testing'
import type { Crew, CrewAgent, PlanTask } from '../types'
import { image, panelTree, type El, type PanelView } from '../hooks/panel/draw'
type PanelFaults = NonNullable<PanelView['faults']>
import { contrast, FONT, SURFACE, TOKENS } from '../hooks/tokens'
import { icon } from '../hooks/icons'
import { crab } from '../hooks/crab'
import { NOW, RESET_5H, RESET_7D, type StateName } from './fixtures/states'
import { fmtReset } from '../hooks/text'
import { alertsOf, EMPTY_CREW, STILL } from '../hooks/model'
import { panelLoopCount, viewOf } from './build'

const all = (e: El | string): El[] => (typeof e === 'string' ? [] : [e, ...(e.children ?? []).flatMap(all)])
const keyOf = (e: El) => e.props?.key as string | undefined
const find = (t: El, key: string) => all(t).find(e => keyOf(e) === key)
const keys = (e: El | undefined) => (e?.children ?? []).flatMap(c => (typeof c === 'string' ? [] : [keyOf(c) ?? '']))
const isImage = (e: El) => e.type === 'Svg' || e.type === 'Client'
const images = (t: El) => all(t).filter(isImage)
const clients = (t: El) => all(t).filter(e => e.type === 'Client').map(e => e.props)
const propsOf = (e: El) => (e.type === 'Client' ? e.props!.props : e.props) as { source: string; alt: string; width: number; press?: string }
// The first image at or under a key: a column is a Box holding its image, a chip is the image itself.
const imgOf = (t: El, key: string) => { const e = find(t, key); return e ? all(e).find(isImage) : undefined }
const sourceOf = (t: El, key: string) => { const e = imgOf(t, key); return e ? propsOf(e).source : '' }
// The words a drawing shows: its markup without the styles, the tooltips and the tags.
const words = (src: string) => src.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<title>[\s\S]*?<\/title>/g, '').replace(/<[^>]+>/g, '')
const cols = (t: El) => keys(find(t, 'cols')).filter(k => k.startsWith('col-'))
const gauges = (s: StateName) => { const v = viewOf(s); return viewOf(s, { ui: { ...v.ui, size: 'gauges' } }) }

// Tags open and close in order; no stray '<', '>' or bare '&' is left in the text.
const wellFormed = (src: string): boolean => {
  const stack: string[] = []
  for (const m of src.replace(/<style>[\s\S]*?<\/style>/g, '').matchAll(/<(\/?)([a-zA-Z][\w:-]*)[^<>]*?(\/?)>/g)) {
    if (m[1]) { if (stack.pop() !== m[2]) return false } else if (!m[3]) stack.push(m[2])
  }
  const text = src.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '')
  return stack.length === 0 && !/[<>]/.test(text) && !/&(?!(amp|lt|gt|quot|apos);)/.test(text)
}
const SHOTS: StateName[] = ['idle', 'busy', 'hydra', 'needsYou', 'failed', 'both', 'context90', 'limitAhead', 'sizeGauges', 'sizeLine', 'codeColumns', 'manyAgents']

test('panel: a flow with no tasks keeps its plan line and draws no empty plan bar', () => {
  const v = viewOf('hydra')
  const t = panelTree({ ...v, crew: { ...v.crew, plan: { ...v.crew.plan!, tasks: [], total: 0, done: 0 } } })
  expect(keys(t)).toEqual(['cols', 'plan-line', 'chips'])
})

test('panel: full size is columns, then the plan, then the chips', () => {
  const t = panelTree(viewOf('hydra'))
  expect(t.type).toBe('Box'); expect(keyOf(t)).toBe('clawpit-panel')
  expect(keys(t)).toEqual(['cols', 'plan-line', 'plan-bar', 'chips'])
  expect(keys(find(t, 'cols')).at(-1)).toBe('toggle')
  expect(propsOf(find(t, 'toggle')!)).toMatchObject({ press: 'size', width: 24, height: 24 })
})

test('panel: gauges size has no plan row and no chips, and has the plan and agents columns', () => {
  const t = panelTree(gauges('hydra'))
  expect(keys(t)).toEqual(['cols'])
  expect(cols(t)).toContain('col-plan'); expect(cols(t).at(-1)).toBe('col-agents')
  expect(keys(find(t, 'col-agents'))).toEqual(['mascot'])
  expect(propsOf(find(t, 'mascot')!).press).toBe('open')
})

test('panel: one line holds context, the hot limits, the plan mini bar and the crab last', () => {
  const t = panelTree(viewOf('sizeLine'))
  expect(keys(t)).toEqual(['line'])
  expect(keys(find(t, 'line')).filter(k => k && k !== 'toggle')).toEqual(['col-context', 'col-7d', 'col-plan', 'mascot'])
  expect(keys(find(t, 'line')).at(-1)).toBe('toggle')
  expect(sourceOf(t, 'toggle')).toContain('class="er"')
})

test('panel: no plan and line size shows the session cost', () => {
  const v = viewOf('busy'), t = panelTree(viewOf('busy', { ui: { ...v.ui, size: 'line' } }))
  expect(keys(find(t, 'line')).filter(k => k.startsWith('col-'))).toEqual(['col-context', 'col-7d', 'col-session'])
  expect(words(sourceOf(t, 'col-session'))).toContain('$267')
})

test('panel: the column count follows the cells', () => {
  expect(cols(panelTree(viewOf('hydra', { bodyColumns: 46 }))).length).toBe(3)
  expect(cols(panelTree(viewOf('hydra', { bodyColumns: 88 }))).length).toBe(6)
  // Below 50% context, so no compact chip widens the context column: the share holds its whole so-what.
  const v = viewOf('hydra'), box = find(panelTree(viewOf('hydra', { bodyColumns: 88, stats: { ...v.stats, context: { ...v.stats.context!, pct: 40 } } })), 'col-context')!
  expect(box.props!.width).toBe(14); expect(propsOf(imgOf(box, 'col-context')!).width).toBe(14 * 8.5)
})

const atContext = (pct: number, alarm = false, bodyColumns = 96) => { const v = viewOf('hydra'); return panelTree(viewOf('hydra', { bodyColumns, stats: { ...v.stats, context: { ...v.stats.context!, pct, alarm } } })) }
const chipOf = (t: El) => { const c = find(find(t, 'col-context')!, 'compact'); return c ? (c.props!.props as { source: string; alt: string; width: number; height: number; press?: string; hover?: boolean; hoverSource?: string }) : undefined }
const chipFits = (t: El) => {
  const box = find(t, 'col-context')!, at = find(box, 'compact-at')!.props!.left as number
  return at + Math.ceil(chipOf(t)!.width / 8.5) <= (box.props!.width as number)
}
test('panel: from 50% context a compact chip sits in the context column, its own pressable Client, inside the divider', () => {
  expect(find(atContext(49), 'compact')).toBeUndefined()
  for (const t of [atContext(50), panelTree(viewOf('hydra')), panelTree(viewOf('context90'))]) {
    const col = find(t, 'col-context')!, chip = find(col, 'compact')!
    expect(chip.type).toBe('Client'); expect(chipOf(t)).toMatchObject({ press: 'compact', hover: true, height: 24 })
    // No extra row; the image fills the column and keeps its one press, with no zone that could run /compact.
    expect(keys(t)).not.toContain('compact')
    const img = propsOf(imgOf(col, 'col-context')!) as { width: number; press?: string; zones?: unknown }
    expect(img.width).toBe((col.props!.width as number) * 8.5); expect(img.press).toBe('context'); expect(img.zones).toBeUndefined()
    expect(find(col, 'compact-at')!.props).toMatchObject({ position: 'absolute', top: 1 })
  }
  // The chip's cells fit inside the context column; the columns still fit the body beside the toggle.
  for (const bodyColumns of [46, 60, 88, 96, 140]) for (const [pct, alarm] of [[60, false], [88, false], [96, true]] as const) {
    const t = atContext(pct, alarm, bodyColumns), ws = cols(t).map(k => find(t, k)!.props!.width as number)
    expect([bodyColumns, pct, chipFits(t)]).toEqual([bodyColumns, pct, true])
    expect(ws.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(bodyColumns - 4)
  }
  const ctx = sourceOf(panelTree(viewOf('context90')), 'col-context')
  expect(words(ctx)).toContain('auto-compacts at 97%'); expect(ctx).toMatch(/class="er"[^>]*>92%</)
})

test('panel: the chip and the warn tone go by the shown, rounded percent', () => {
  expect(find(atContext(49.6), 'compact')).toBeDefined()   // reads 50%
  expect(chipOf(atContext(69.6))!.source).toContain('<path class="s-warn"')   // reads 70%
})
test('panel: the chip icon takes the context dial\'s tone; the word stays "compact" at one width', () => {
  const widths = new Set<number>()
  for (const [pct, alarm, tone] of [[55, false, 'accent'], [75, false, 'warn'], [92, true, 'er']] as const) {
    const t = atContext(pct, alarm), chip = chipOf(t)!
    expect(chip.source).toContain(`<path class="s-${tone}"`)
    expect(sourceOf(t, 'col-context')).toContain(`class="s-${tone}"`)
    expect(words(chip.source)).toBe('compact')
    widths.add(chip.width)
  }
  expect(widths.size).toBe(1)
})

test('panel: at rest the chip word is muted 400 on the wash; in alarm er 600 on needTint', () => {
  const rest = chipOf(atContext(60))!, alarm = chipOf(atContext(92, true))!
  expect(rest.source).toContain('class="wash"'); expect(rest.source).toMatch(/<text class="muted"[^>]*font-size="11">compact</)
  expect(alarm.source).toContain('class="needTint"'); expect(alarm.source).toMatch(/<text class="er"[^>]*font-size="11" font-weight="600">compact</)
  expect(rest.alt).toBe('Compact context: runs /compact')
  expect(alarm.alt).toBe('Compact context now: auto-compacts at 97%')
  // needTint laid over the surface, then er and warn on it: at least 4.5:1 in both modes.
  const over = (rgba: string, bg: string) => {
    const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number), n = parseInt(bg.slice(1), 16)
    return '#' + [r, g, b].map((c, i) => Math.round(c * a + ((n >> (16 - 8 * i)) & 255) * (1 - a)).toString(16).padStart(2, '0')).join('')
  }
  for (const m of ['dark', 'light'] as const) for (const t of ['er', 'warn'] as const) expect([t, m, contrast(TOKENS[t][m], over(TOKENS.needTint[m], SURFACE[m])) >= 4.5]).toEqual([t, m, true])
})

test('panel: where the column cannot give the chip its cells, the chip is the icon alone', () => {
  const t = atContext(60, false, 30), chip = chipOf(t)!
  expect(chip.width).toBe(24); expect(words(chip.source)).toBe(''); expect(chip.source).toContain('<path class="s-accent"')
  expect(chipFits(t)).toBe(true)
  expect(chip.alt).toBe('Compact context: runs /compact')
  // Nor does the whole chip take a warning's first clause: there the chip is its icon and the 7d warning stays.
  const code = panelTree(viewOf('codeColumns', { bodyColumns: 60 }))
  expect(chipOf(code)!.width).toBe(24); expect(lastText(sourceOf(code, 'col-7d'))).toBe('on pace for 131%')
})

test('panel: a looping client has the same props one second later', () => {
  const a = clients(panelTree(viewOf('needsYou'))), b = clients(panelTree(viewOf('needsYou', { now: NOW + 1000 })))
  expect(b).toEqual(a); expect(a.length).toBeGreaterThan(0)
})

test('panel: alert chips share one client; every chip, still ones too, is a Client that opens the pane', () => {
  const t = panelTree(viewOf('both')), alert = find(t, 'chips-alert')!
  expect(alert.type).toBe('Client')
  expect(all(find(t, 'chips')!).filter(isImage).map(keyOf)[0]).toBe('chips-alert')
  expect(find(t, 'chip-pln')).toBeUndefined(); expect(find(t, 'chip-e2e')).toBeUndefined()
  expect(words(propsOf(alert).source)).toContain('Ship the release notes'); expect(words(propsOf(alert).source)).toContain('Could not reach Postgres')
  const v = viewOf('hydra'), h = panelTree(v)
  const still = v.crew.agents.find(a => a.state === 'running' && !v.loops.walkers.includes(a.id))!
  for (const id of [still.id, ...v.loops.walkers]) expect(find(h, `chip-${id}`)!.type).toBe('Client')
  expect(propsOf(alert).press).toBe(`open:${viewOf('both').crew.agents.find(a => a.state === 'need')!.id}`)
  expect(propsOf(find(h, `chip-${still.id}`)!).press).toBe(`open:${still.id}`)
})

test('panel: a chip presses open:<its id>; in the shared alert image each chip has its own zone; +N more opens the pane', () => {
  const v = viewOf('hydra'), t = panelTree(v)
  for (const a of v.crew.agents) expect(propsOf(find(t, `chip-${a.id}`)!).press).toBe(`open:${a.id}`)
  const b = viewOf('both'), alerts = [...b.crew.agents.filter(a => a.state === 'need'), ...b.crew.agents.filter(a => a.state === 'failed')]
  const p = propsOf(find(panelTree(b), 'chips-alert')!) as ReturnType<typeof propsOf> & { zones: { to: number; press: string }[] }
  expect(p.press).toBe(`open:${alerts[0].id}`)
  expect(p.zones.map(z => z.press)).toEqual(alerts.map(a => `open:${a.id}`))
  expect(p.zones.at(-1)!.to).toBe(p.width)
  expect(p.zones.every((z, i) => i === 0 || z.to > p.zones[i - 1].to)).toBe(true)
  // The red overflow chip and the muted '+N more' keep the plain open.
  const crowd = propsOf(find(panelTree(alertCrowd(6, 0)), 'chips-alert')!) as typeof p
  expect(crowd.zones.at(-1)!.press).toBe('open')
  const many = viewOf('manyAgents')
  expect(propsOf(find(panelTree({ ...many, crew: { ...many.crew, agents: many.crew.agents.slice(0, 40) }, bodyColumns: 60 }), 'chip-more')!).press).toBe('open')
  expect(propsOf(find(panelTree(gauges('hydra')), 'mascot')!).press).toBe('open')
})

test('panel: the limit columns press usage and the context column presses context, in every size; tests has no press', () => {
  for (const v of [viewOf('hydra'), gauges('hydra'), viewOf('sizeLine'), viewOf('limitAhead')]) {
    const t = panelTree(v)
    expect(propsOf(imgOf(t, 'col-context')!).press).toBe('context')
    for (const k of ['col-5h', 'col-7d']) { const e = imgOf(t, k); if (e) expect(propsOf(e).press).toBe('usage') }
    expect(imgOf(t, 'col-5h') ?? imgOf(t, 'col-7d')).toBeDefined()
  }
  const v = viewOf('hydra'), tests = imgOf(panelTree(viewOf('hydra', { busy: false, bodyColumns: 140, stats: { ...v.stats, tests: { passed: 1, failed: 2, at: NOW, failedNames: ['a'] } } })), 'col-tests')!
  expect(tests.type).toBe('Svg'); expect(propsOf(tests).press).toBeUndefined()
})

test('panel: the session column presses costs and is a still Client; no other column gains a press', () => {
  const PRESS: Record<string, string> = { 'col-context': 'context', 'col-5h': 'usage', 'col-7d': 'usage', 'col-session': 'costs' }
  for (const s of SHOTS) for (const t of [panelTree(viewOf(s)), panelTree(gauges(s)), panelTree(viewOf(s, { bodyColumns: 140 }))]) {
    for (const k of keys(find(t, 'cols')).filter(k => k.startsWith('col-') && k !== 'col-agents')) expect([k, propsOf(imgOf(t, k)!).press]).toEqual([k, PRESS[k]])
    const ses = imgOf(t, 'col-session')
    if (ses) { expect(ses.type).toBe('Client'); expect(propsOf(ses).source).not.toContain('infinite') }
  }
  // The one-line size's session item too.
  const v = viewOf('busy'), line = panelTree(viewOf('busy', { ui: { ...v.ui, size: 'line' } }))
  expect(propsOf(imgOf(line, 'col-session')!).press).toBe('costs')
})

// The gauges plugin has no Agents pane: alone, the session column and the one-line session item press nothing; the rest keep theirs.
test('panel: alone, the session column and item press nothing; every other press stays', () => {
  const PRESS: Record<string, string | undefined> = { 'col-context': 'context', 'col-5h': 'usage', 'col-7d': 'usage', 'col-session': undefined }
  for (const s of ['idle', 'busy', 'context90', 'limitAhead'] as const) for (const size of ['full', 'gauges', 'line'] as const) for (const w of [60, 96, 140]) {
    const v = viewOf(s, { crew: EMPTY_CREW, loops: STILL, armed: false, bodyColumns: w, alone: true }), t = panelTree({ ...v, ui: { ...v.ui, size } })
    for (const k of (size === 'line' ? keys(find(t, 'line')) : keys(find(t, 'cols'))).filter(k => k.startsWith('col-'))) expect([k, propsOf(imgOf(t, k)!).press]).toEqual([k, PRESS[k]])
    if (size === 'line' || w >= 96) expect(imgOf(t, 'col-session')).toBeDefined()   // at 60 cells the four columns before it fill the row
    expect(all(t).some(e => isImage(e) && /costs|open/.test(propsOf(e).press ?? ''))).toBe(false)
  }
})

test('panel: a failed test run names its failing tests: the so-what the first, the alt and the title all', () => {
  const v = viewOf('hydra'), names = ['panel: wording', 'tests: keeps the names', 'a <b> & c']
  const at = (failedNames: string[]) => propsOf(imgOf(panelTree(viewOf('hydra', { busy: false, bodyColumns: 140, stats: { ...v.stats, tests: { passed: 3, failed: 3, at: NOW - 42_000, failedNames } } })), 'col-tests')!)
  const p = at(names)
  expect(p.source).toMatch(/>panel: wording</)
  expect(p.source).toContain('<title>panel: wording, tests: keeps the names, a &lt;b&gt; &amp; c</title>')
  expect(p.alt).toBe('tests: 3 failed, <1m ago. Failing: panel: wording, tests: keeps the names, a <b> & c')
  expect(wellFormed(p.source)).toBe(true)
  // A long first name is cut to the column with an ellipsis.
  const long = at([`${'very long test name '.repeat(6)}end`])
  expect(words(long.source)).toMatch(/very long test.*…/); expect(long.alt).toContain('end')
  // No names: the age, as before, and no title.
  expect(at([]).source).not.toContain('<title>')
})

test('panel: a flow with no tasks draws no empty mini bar and no dangling Tasks clause at the folded sizes', () => {
  const none = (v: ReturnType<typeof viewOf>) => ({ ...v, crew: { ...v.crew, plan: { ...v.crew.plan!, tasks: [], total: 0, done: 0 } } })
  for (const t of [panelTree(none(gauges('hydra'))), panelTree(none(viewOf('sizeLine')))]) {
    const p = propsOf(imgOf(t, 'col-plan')!)
    expect(p.alt).not.toContain('Tasks:')
    expect(p.source).not.toContain('<title>')
  }
  // Without a mini bar the value starts where the text does, not past a 58 px (gauges) or 54 px (line) blank.
  const g = propsOf(imgOf(panelTree(none(gauges('hydra'))), 'col-plan')!).source
  expect(g).not.toMatch(/<g transform="translate\([^)]*\)"><\/g>/)
  expect(Number(/<text [^>]*x="([\d.]+)"[^>]*>0\/0</.exec(g)?.[1])).toBeLessThan(30)
  const l = propsOf(imgOf(panelTree(none(viewOf('sizeLine'))), 'col-plan')!).source
  expect(Number(/<text [^>]*x="([\d.]+)"/.exec(l)?.[1])).toBe(0)
})

test('panel: the plan bar and the folded mini bars name each task and its state', () => {
  const list = 'schema done, api done, savvy-progress implement in progress, e2e tests in progress, cache-tax review c1 in progress, plan the release in progress, merge not started'
  const bar = propsOf(find(panelTree(viewOf('hydra')), 'plan-bar')!)
  expect(bar.alt).toBe(`tasks: ${list}`); expect(bar.source).toContain(`<title>${list}</title>`)
  for (const t of [panelTree(gauges('hydra')), panelTree(viewOf('sizeLine'))]) {
    const p = propsOf(imgOf(t, 'col-plan')!)
    expect(p.alt).toContain(`. Tasks: `); expect(p.source).toContain('<title>schema done, api done, ')
    expect('interactive' in p).toBe(false)
  }
  const f = propsOf(find(panelTree(viewOf('failed')), 'plan-bar')!)
  expect(f.alt).toMatch(/e2e tests failed/)
})
test('panel: a needs-you task on the plan bar carries a ? mark, not colour alone', () => {
  const ask = icon('ask', 10, 's-er'), need = sourceOf(panelTree(viewOf('needsYou')), 'plan-bar')
  expect(need).toContain(ask)
  expect(need.indexOf(ask)).toBeLessThan(need.indexOf('>e2e tests<'))
  expect(sourceOf(panelTree(viewOf('hydra')), 'plan-bar')).not.toContain(ask)
})

test('panel: with nothing live and the task names hidden, the plan line names the next task', () => {
  const line = (v: ReturnType<typeof viewOf>) => propsOf(find(panelTree(v), 'plan-line')!)
  const wide = line(viewOf('filePlan'))
  expect(words(wide.source)).toContain('5/12 tasks · next: auth flow')
  expect(wide.source).toMatch(/<tspan class="muted">[^<]* · next: auth flow<\/tspan>/)
  expect(wide.alt).toBe('Site rebuild, phase delegate, 5 of 12 tasks, next: auth flow')
  // dropped whole where it does not fit; the alt keeps it
  const narrow = line(viewOf('filePlan', { bodyColumns: 36 }))
  expect(words(narrow.source)).not.toContain('next'); expect(narrow.alt).toContain('next: auth flow')
  // a long name is cut with an ellipsis but never under 8 characters, else the clause goes
  const v = viewOf('filePlan'), plan = v.crew.plan!, named = plan.tasks.map(t => (t.name === 'auth flow' ? { ...t, name: 'create the user model and its migration' } : t))
  const seen = new Set<string>()
  for (let bodyColumns = 36; bodyColumns <= 96; bodyColumns++) {
    const said = words(line({ ...v, bodyColumns, crew: { ...v.crew, plan: { ...plan, tasks: named } } }).source).match(/next: (.*)$/)?.[1]
    if (said?.endsWith('…')) expect([...said.slice(0, -1).trim()].length).toBeGreaterThanOrEqual(8)
    seen.add(said === undefined ? 'none' : said.endsWith('…') ? 'cut' : 'whole')
  }
  expect([...seen].sort()).toEqual(['cut', 'none', 'whole'])
})

test('panel: no next clause while a task is live, waiting or failed, or while the bar names its tasks', () => {
  const hasNext = (v: ReturnType<typeof viewOf>) => { const p = propsOf(find(panelTree(v), 'plan-line')!); return words(p.source).includes('next:') || p.alt.includes('next:') }
  const v = viewOf('filePlan'), plan = v.crew.plan!
  for (const state of ['live', 'need', 'failed'] as const)
    expect(hasNext({ ...v, crew: { ...v.crew, plan: { ...plan, tasks: plan.tasks.map((t, i) => (i === 3 ? { ...t, state } : t)) } } })).toBe(false)
  expect(hasNext(viewOf('planOutOfOrder'))).toBe(false)
  const h = viewOf('hydra'), quiet = { ...h.crew.plan!, tasks: h.crew.plan!.tasks.map(t => (t.state === 'done' ? t : { ...t, state: 'todo' as const })) }
  expect(hasNext({ ...h, crew: { ...h.crew, plan: quiet } })).toBe(false)
})

test('panel: the plan bar and the folded mini bars turn as many segments green as the plan count', () => {
  const green = (src: string) => (src.match(/<rect [^>]*class="ok"/g) ?? []).length
  for (const s of ['hydra', 'filePlan', 'planOutOfOrder'] as const) for (let bodyColumns = 36; bodyColumns <= 64; bodyColumns += 2) {
    const v = viewOf(s, { bodyColumns }), done = v.crew.plan!.done
    expect(green(sourceOf(panelTree(v), 'plan-bar'))).toBe(done)
    for (const size of ['gauges', 'line'] as const) {
      const col = sourceOf(panelTree({ ...v, ui: { ...v.ui, size } }), 'col-plan')
      if (col) expect(green(col)).toBe(done)
    }
  }
  expect(green(sourceOf(panelTree(gauges('filePlan')), 'col-plan'))).toBe(5)
})

// The words of the last <text> in a drawing: the folded column's alert line.
const lastText = (src: string) => words([...src.matchAll(/<text[^>]*>(.*?)<\/text>/g)].at(-1)![1])
test('panel: the folded alert line keeps " needs you" and " failed" whole and cuts only the title', () => {
  const v = viewOf('needsYou'), need = v.crew.agents.find(a => a.state === 'need')!
  const say = (title: string, state: 'need' | 'failed', bodyColumns: number) => {
    const agents = v.crew.agents.map((a): CrewAgent => (a.id === need.id ? { ...a, title, state, reason: 'broke' } : a))
    return lastText(propsOf(find(panelTree(viewOf('needsYou', { crew: { ...v.crew, agents }, ui: { ...v.ui, size: 'gauges' }, bodyColumns })), 'mascot')!).source)
  }
  const long = 'rewrite the whole release pipeline'
  const seen = new Set<string>()
  for (const cols of [46, 60, 74, 88, 96, 140]) for (const state of ['need', 'failed'] as const) {
    const tail = state === 'need' ? 'needs you' : 'failed', s = say(long, state, cols)
    const m = s.match(new RegExp(`^(.+)… ${tail}$`))
    if (s === `${long} ${tail}`) seen.add('whole')
    else if (m) { expect(m[1].length).toBeGreaterThanOrEqual(6); seen.add('cut') }
    else { expect(s).toBe(tail); seen.add('tail') }
  }
  expect([...seen].sort()).toEqual(['cut', 'tail'])
  expect(say('docs', 'need', 60)).toBe('docs needs you')
})

test('panel: a two-clause so-what drops whole clauses right to left, never cutting a number', () => {
  const v = viewOf('hydra'), soOf = (t: El, key: string) => lastText(sourceOf(t, key))
  // At 88 cells the tokens and session columns have cells to spare, so the long clause claims them.
  const ctx = panelTree(viewOf('hydra', { bodyColumns: 88, stats: { ...v.stats, context: { ...v.stats.context!, turnsLeft: 123_456_789 } } }))
  expect(soOf(ctx, 'col-context')).toBe('~123456789 left · 34% msgs')
  expect(soOf(ctx, 'col-turn')).toBe('+38 −6 · ≈$0.42')
  // Past those cells the long clause cannot claim, so it goes whole.
  // (The limits' reset clauses are left out here: they would claim the spare cells first.)
  const noResets = v.stats.limits.map(({ resetsAt: _, ...l }) => l)
  const ctxWide = panelTree(viewOf('hydra', { bodyColumns: 60, stats: { ...v.stats, limits: noResets, context: { ...v.stats.context!, turnsLeft: 123_456_789_012 } } }))
  expect(soOf(ctxWide, 'col-context')).toBe('~123456789012 left')
  const ses = panelTree(viewOf('hydra', { bodyColumns: 76, stats: { ...v.stats, session: { ...v.stats.session, lastTurnUsd: 123_456_789 } } }))
  expect(soOf(ses, 'col-session')).toBe('last turn $123456789')
  // One clause that does not fit goes whole: never 'last turn $12…' nor 'last turn…'.
  const sesWide = panelTree(viewOf('hydra', { bodyColumns: 74, stats: { ...v.stats, session: { ...v.stats.session, lastTurnUsd: 123_456_789_012_345 } } }))
  expect(soOf(sesWide, 'col-session')).toBe('')
  // A long cost claims the spare cells whole, never '$12…'.
  const turn = panelTree(viewOf('hydra', { bodyColumns: 88, stats: { ...v.stats, turn: { ...v.stats.turn!, costUsd: 123_456.78 } } }))
  expect(soOf(turn, 'col-turn')).toBe('+38 −6 · $123457')
  const r5 = `resets ${fmtReset(RESET_5H, NOW)}`, r7 = `resets ${fmtReset(RESET_7D, NOW)}`
  const whole = ['~7 left · 34% msgs', '~7 left', 'auto-compacts at 97%', 'last turn $2.46', 'on pace for 58%', 'on pace for 131%', '+38 −6 · ≈$0.42', '+38 −6', '',
    r5, `${r5} · on pace for 58%`, `on pace for 131% · ${r5}`, `on pace for 131% · ${r7}`]
  for (const s of ['hydra', 'context90', 'limitAhead'] as const) for (const bodyColumns of [46, 60, 88, 96]) {
    const t = panelTree(viewOf(s, { bodyColumns }))
    for (const k of ['col-context', 'col-turn', 'col-session', 'col-5h', 'col-7d']) if (find(t, k)) expect([k, whole.includes(soOf(t, k))]).toEqual([k, true])
  }
})

test('panel: a column that drops a clause anyway gives up the cells above its floor', () => {
  // Under three turns there is no tokens column, so at 74 cells the turn column is the one squeezed beside Compact.
  const s = viewOf('context90').stats, t = panelTree(viewOf('context90', { bodyColumns: 74, stats: { ...s, session: { ...s.session, turns: 2 } } }))
  const soOf = (key: string) => lastText(sourceOf(t, key))
  expect(soOf('col-turn')).toBe('+38 −6')
  expect(soOf('col-7d')).toBe('on pace for 131%')
  expect(soOf('col-session')).toBe('last turn $2.46')
  expect(cols(t).map(k => find(t, k)!.props!.width as number).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(70)
})

test('panel: the failed chip pulses only while armed', () => {
  expect(sourceOf(panelTree(viewOf('failed')), 'chips-alert')).toContain('animation')
  expect(sourceOf(panelTree(viewOf('failed', { armed: false })), 'chips-alert')).not.toContain('animation')
})

test('panel: wording', () => {
  const hydra = panelTree(viewOf('hydra')), failed = panelTree(viewOf('failed'))
  expect(words(sourceOf(hydra, 'chip-imp'))).toContain('3/5 · ~2m left')
  expect(words(sourceOf(hydra, 'chip-rev'))).toContain('1/4 · ~4m left · slower')
  expect(words(sourceOf(failed, 'chip-rev'))).toContain('1/4 · ~4m left · 3 failed tries')
  expect(sourceOf(failed, 'chip-rev')).toMatch(/class="warn"[^>]*>1\/4 · ~4m left · 3 failed tries</)
  expect(words(sourceOf(failed, 'chips-alert'))).toContain('failed · Could not reach Postgres on :5432')
  // The so-what is cut to the column; the alt carries the whole sentence.
  const mascot = propsOf(find(panelTree(gauges('hydra')), 'mascot')!)
  expect(mascot.alt).toContain('next: savvy-progress implement · ~2m left'); expect(words(mascot.source)).toMatch(/next: savvy-.*…$/)
  expect(words(sourceOf(hydra, 'plan-line'))).toContain('2/7 tasks · ~9m left')

  const code = panelTree(viewOf('codeColumns', { bodyColumns: 96 }))
  expect(cols(code)).toEqual(['col-context', 'col-5h', 'col-7d', 'col-session', 'col-reuse', 'col-callers'])
  expect(cols(panelTree(viewOf('codeColumns', { bodyColumns: 60 })))).toEqual(['col-context', 'col-5h', 'col-7d', 'col-session'])
  const reuse = sourceOf(code, 'col-reuse'), callers = propsOf(imgOf(code, 'col-callers')!)
  expect(reuse).toMatch(/class="fg"[^>]*>72%</); expect(reuse).toMatch(/class="muted"[^>]*>18 used · 7 new</)
  expect(callers.source).toMatch(/class="warn"[^>]*>2 open</)
  expect(callers.alt).toContain('hooks/band.ts:41, tests/fold.test.ts:12')
  expect(words(callers.source)).toContain('hooks/band.ts:41'); expect(words(callers.source)).toMatch(/…$/)
})

test('panel: a hostile chip title still yields well-formed svg', () => {
  const v = viewOf('hydra'), agents = v.crew.agents.map((a, i): CrewAgent => (i === 0 ? { ...a, title: '<b>&"\u0000' } : a))
  const sources = images(panelTree({ ...v, crew: { ...v.crew, agents } })).map(e => propsOf(e).source)
  expect(sources.every(wellFormed)).toBe(true)
  expect(sources.some(s => s.includes('&lt;b&gt;'))).toBe(true)
  expect(sources.some(s => s.includes('\u0000'))).toBe(false)
})

test('panel: every image has an alt and every client is under the size cap', () => {
  for (const s of SHOTS)
    for (const t of [panelTree(viewOf(s)), panelTree(gauges(s)), panelTree(viewOf(s, { bodyColumns: 60 }))]) {
      expect(images(t).every(e => propsOf(e).alt.trim().length > 0)).toBe(true)
      expect(all(t).filter(e => e.type === 'Client').every(e => JSON.stringify(e.props!.props).length <= 60_000)).toBe(true)
      expect(images(t).every(e => !/NaN|Infinity|undefined/.test(propsOf(e).source + propsOf(e).alt))).toBe(true)
    }
  expect(() => image('big', { source: 'x'.repeat(60_001), alt: 'a', width: 1, height: 1 }, true)).toThrow()
})

test('panel: every image names the whole font list, its quotes escaped in the attribute', () => {
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  const fonts = SHOTS.flatMap(s => images(panelTree(viewOf(s))).flatMap(e => [...propsOf(e).source.matchAll(/<g font-family="([^"]*)"/g)].map(m => unescape(m[1]))))
  expect(fonts.length).toBeGreaterThan(0)
  expect(fonts.every(f => f === FONT)).toBe(true)
})

test('panel: forty agents collapse into a +N more chip on the two chip rows (CHIP_ROWS)', () => {
  const v = viewOf('manyAgents'), crew = { ...v.crew, agents: v.crew.agents.slice(0, 40) }
  const t = panelTree({ ...v, crew, bodyColumns: 60 })
  const rows = (find(t, 'chips')!.children as El[])
  expect(rows.length).toBe(2)
  const chips = rows.flatMap(r => r.children as El[]), more = find(t, 'chip-more')!
  expect(chips.at(-1)).toBe(more)
  expect(words(propsOf(more).source)).toBe(`+${40 - (chips.length - 1)} more`)
  for (const r of rows) expect((r.children as El[]).reduce((w, c) => w + propsOf(c).width, 0)).toBeLessThanOrEqual(60 * 8.5)
})

test('panel: past forty tasks the plan bar is three proportional parts', () => {
  const v = viewOf('hydra'), tasks: PlanTask[] = Array.from({ length: 41 }, (_, i) => ({ name: `t${i}`, state: i < 20 ? 'done' : i < 30 ? 'live' : 'todo', fill: 0.5 }))
  const src = sourceOf(panelTree({ ...v, crew: { ...v.crew, plan: { ...v.crew.plan!, tasks, total: 41, done: 20 } } }), 'plan-bar')
  expect(src.match(/<rect /g)!.length).toBe(3); expect(words(src)).toBe('')
})

test('panel: many alert chips stay within the width; the alerts left out go red, the normal chips left out count into +N more', () => {
  for (const n of [3, 8, 12]) for (const bodyColumns of [60, 96]) {
    const v = viewOf('manyAgents'), agents = v.crew.agents.slice(0, 20).map((a, i): CrewAgent => (i < n ? { ...a, state: 'need', question: `Which schema should worker ${i + 1} use?` } : a))
    const t = panelTree({ ...v, crew: { ...v.crew, agents }, bodyColumns }), W = bodyColumns * 8.5
    const rows = find(t, 'chips')!.children as El[], chips = rows.flatMap(r => r.children as El[])
    for (const r of rows) expect((r.children as El[]).reduce((w, c) => w + propsOf(c).width, 0)).toBeLessThanOrEqual(W)
    const alerts = propsOf(find(t, 'chips-alert')!).alt.split('; '), over = Number(alerts.at(-1)!.match(/^(\d+) more need you$/)?.[1] ?? 0)
    expect(alerts.length - (over ? 1 : 0) + over).toBe(n)
    const shown = chips.filter(c => keyOf(c) !== 'chip-more' && keyOf(c) !== 'chips-alert').length
    const more = find(t, 'chip-more')
    expect(more ? words(propsOf(more).source) : '').toBe(shown < 20 - n ? `+${20 - n - shown} more` : '')
  }
})

test('panel: a failed chip with no reason and no end time shows no running clock', () => {
  const v = viewOf('failed'), strip = (now: number) => {
    const agents = v.crew.agents.map((a): CrewAgent => (a.state === 'failed' ? { ...a, reason: undefined, endedAt: undefined } : a))
    return clients(panelTree({ ...v, now, crew: { ...v.crew, agents } }))
  }
  expect(strip(NOW + 1000)).toEqual(strip(NOW))
})

test('panel: a helper that waits on you while the pane is closed dresses the crab, dots the toggle and leads the alert chips', () => {
  const wait = (s: 'hydra' | 'failed') => {
    const v = viewOf(s), agents = v.crew.agents.map((a): CrewAgent => (a.id !== 'rev' ? a : {
      ...a, helpers: a.helpers.map((h): CrewAgent => (h.id === 'k1' ? { ...h, state: 'need', prop: 'wait', question: 'Which guard should I keep?', waitingSince: NOW - 30_000 } : h)) }))
    return (size: 'full' | 'gauges' | 'line') => viewOf(s, { crew: { ...v.crew, agents }, ui: { ...v.ui, paneOpen: false, size } })
  }
  const hydra = wait('hydra')
  for (const size of ['gauges', 'line'] as const) {
    const v = hydra(size), t = panelTree(v)
    expect(v.loops.mascot).toBe('hop')
    expect(propsOf(find(t, 'mascot')!).alt).toContain('find callers of guard needs you')
    expect(propsOf(find(t, 'toggle')!).alt).toMatch(/\. An agent needs you$/)
    expect(sourceOf(t, 'toggle')).toContain('class="er"')
  }
  const alert = propsOf(find(panelTree(hydra('full')), 'chips-alert')!)
  expect(alert.alt).toBe('find callers of guard: Which guard should I keep?')
  // need, then a top-level failed agent; the failed helper gets no chip of its own.
  const failed = panelTree(wait('failed')('full')), order = propsOf(find(failed, 'chips-alert')!).alt.split('; ').map(s => s.split(':')[0])
  expect(order).toEqual(['find callers of guard', 'e2e tests'])
  expect(find(failed, 'chip-k1')).toBeUndefined()
})

test('panel: a helper of a helper that waits on you gets a chip and dresses the crab', () => {
  const v = viewOf('hydra'), agents = v.crew.agents.map((a): CrewAgent => (a.id !== 'rev' ? a : {
    ...a, helpers: a.helpers.map((h): CrewAgent => (h.id !== 'k1' ? h : {
      ...h, helpers: [{ ...h, id: 'k3', title: 'read the guard', parentId: 'k1', state: 'need', prop: 'wait', question: 'Keep the old key?', waitingSince: NOW - 30_000, helpers: [] }] })) }))
  const at = (size: 'full' | 'gauges') => panelTree(viewOf('hydra', { crew: { ...v.crew, agents }, ui: { ...v.ui, paneOpen: false, size } }))
  expect(propsOf(find(at('full'), 'chips-alert')!).alt).toBe('read the guard: Keep the old key?')
  expect(propsOf(find(at('gauges'), 'mascot')!).alt).toContain('read the guard needs you')
})

test('panel: a helper that failed dresses the crab and dots the toggle, but gets no chip of its own', () => {
  const v = viewOf('hydra'), agents = v.crew.agents.map((a): CrewAgent => (a.id !== 'rev' ? a : {
    ...a, helpers: a.helpers.map((h): CrewAgent => (h.id === 'k1' ? { ...h, state: 'failed', reason: 'No callers found' } : h)) }))
  const at = (size: 'full' | 'gauges' | 'line') => panelTree(viewOf('hydra', { crew: { ...v.crew, agents }, ui: { ...v.ui, paneOpen: false, size } }))
  for (const size of ['gauges', 'line'] as const) {
    const t = at(size)
    expect(propsOf(find(t, 'mascot')!).alt).toContain('find callers of guard failed')
    expect(propsOf(find(t, 'toggle')!).alt).toMatch(/\. An agent failed$/)
    expect(sourceOf(t, 'toggle')).toContain('class="er"')
  }
  const full = at('full')
  expect(find(full, 'chips-alert')).toBeUndefined(); expect(find(full, 'chip-k1')).toBeUndefined()
  // No phantom pulse: the loops the view counts are the looping drawings the tree carries.
  const fv = viewOf('hydra', { crew: { ...v.crew, agents }, ui: { ...v.ui, paneOpen: false, size: 'full' } })
  expect(panelLoopCount(fv)).toBe(images(panelTree(fv)).filter(e => propsOf(e).source.includes('infinite')).length)
})

test('panel: every animated drawing ends with the reduced-motion rule, the needle settles included', () => {
  const settles = { context: { from: 40, to: 58 }, '5h': { from: 10, to: 21 }, '7d': { from: 50, to: 63 } }
  for (const size of ['full', 'gauges', 'line'] as const) {
    const v = viewOf('hydra', { settles }), t = panelTree(viewOf('hydra', { settles, ui: { ...v.ui, size } }))
    const animated = images(t).map(e => propsOf(e).source).filter(s => s.includes('animation:'))
    expect(animated.some(s => s.includes('@keyframes nd'))).toBe(true)
    for (const s of animated) expect(s).toContain('prefers-reduced-motion')
  }
})

test('panel: a test run under a minute ago reads "<1m ago"', () => {
  const v = viewOf('hydra')
  const t = panelTree(viewOf('hydra', { stats: { ...v.stats, tests: { passed: 179, failed: 0, at: NOW - 42_000 } }, busy: false, bodyColumns: 140 }))
  expect(sourceOf(t, 'col-tests')).toContain('&lt;1m ago')
})

// Twenty workers, the first `need` waiting on you and the next `failed` failed, at 60 cells.
const alertCrowd = (need: number, failed: number, over: Partial<ReturnType<typeof viewOf>> = {}) => {
  const v = viewOf('manyAgents'), agents = v.crew.agents.slice(0, 20).map((a, i): CrewAgent =>
    (i < need ? { ...a, state: 'need', question: `Which schema should worker ${i + 1} use?` } : i < need + failed ? { ...a, state: 'failed', reason: `worker ${i + 1} broke` } : a))
  const crew = { ...v.crew, agents, counts: { ...v.crew.counts, need, failed, running: 20 - need - failed } }
  return viewOf('manyAgents', { crew, bodyColumns: 60, ...over })
}
const alertRow = (t: El) => {
  const img = find(t, 'chips-alert')!, p = propsOf(img), alts = p.alt.split('; ')
  return { img, p, alts, shown: alts.length - 1, last: alts.at(-1)! }
}

test('panel: alerts past one row collapse into a red +N need you chip, never into +N more', () => {
  const t = panelTree(alertCrowd(6, 0)), W = 60 * 8.5, { p, shown, last } = alertRow(t)
  const n = 6 - shown
  expect(shown).toBeGreaterThan(0); expect(n).toBeGreaterThan(0)
  expect(words(p.source).endsWith(`+${n} need you`)).toBe(true)
  expect(p.source).toMatch(new RegExp(`class="red"/><text fill="#fff"[^>]*>\\+${n} need you</text>`))
  expect(last).toBe(`${n} more need you`)
  expect(p.width).toBeLessThanOrEqual(W)
  const rows = find(t, 'chips')!.children as El[]
  for (const r of rows) expect((r.children as El[]).reduce((w, c) => w + propsOf(c).width, 0)).toBeLessThanOrEqual(W)
  // The muted '+N more' counts only the normal chips left out.
  const normal = rows.flatMap(r => r.children as El[]).filter(c => keyOf(c) !== 'chips-alert' && keyOf(c) !== 'chip-more').length
  expect(words(propsOf(find(t, 'chip-more')!).source)).toBe(`+${20 - 6 - normal} more`)
})

test('panel: the red overflow chip reads +N failed only when no agent in it needs you', () => {
  const mix = alertRow(panelTree(alertCrowd(3, 3, { armed: true })))
  expect(words(mix.p.source).endsWith(`+${6 - mix.shown} need you`)).toBe(true)
  expect(mix.last).toMatch(/^\d+ more need you, 3 failed$/)
  const failed = alertRow(panelTree(alertCrowd(1, 5, { armed: true })))
  expect(words(failed.p.source).endsWith(`+${6 - failed.shown} failed`)).toBe(true)
  expect(failed.last).toBe(`${6 - failed.shown} more failed`)
})

test('panel: the red overflow chip pulses inside the alert chips client, and the loop count still matches', () => {
  const v = alertCrowd(6, 0), t = panelTree(v), { img, p } = alertRow(t)
  expect(v.loops.chipPulse).toBe(true)
  expect(img.type).toBe('Client'); expect(alertRow(t).last).toMatch(/^\d+ more need you$/)
  expect(p.source.match(/class="s-halo35 pulse"/g)!.length).toBe(alertRow(t).alts.length)
  expect(panelLoopCount(v)).toBe(images(t).filter(e => propsOf(e).source.includes('infinite')).length)
})

// A chip's tooltips: the `<title>` texts in its drawing, in order.
const tips = (src: string) => [...src.matchAll(/<g><title>([^<]*)<\/title>/g)].map(m => m[1])
const withAgent = (v: ReturnType<typeof viewOf>, id: string, over: Partial<CrewAgent>) =>
  ({ ...v, crew: { ...v.crew, agents: v.crew.agents.map(a => (a.id === id ? { ...a, ...over } : a)) } })

test('panel: a cut chip carries its full text as a tooltip and is never interactive', () => {
  const v = viewOf('hydra'), still = v.crew.agents.find(a => a.state === 'running' && !v.loops.walkers.includes(a.id))!
  const long = 'rewrite the whole release pipeline so that every channel ships from one tagged build'
  const chip = find(panelTree(withAgent(v, still.id, { title: long })), `chip-${still.id}`)!, p = propsOf(chip) as ReturnType<typeof propsOf> & { interactive?: boolean }
  expect(chip.type).toBe('Client')
  expect(words(p.source)).toContain('…')
  expect(tips(p.source)).toHaveLength(1)
  expect(tips(p.source)[0].startsWith(`${long}: `)).toBe(true)
  expect('interactive' in p).toBe(false)
  // Capped at 300 characters, and the same one second later.
  const huge = 'x'.repeat(400), q = propsOf(find(panelTree(withAgent(v, still.id, { title: huge })), `chip-${still.id}`)!)
  expect(tips(q.source)[0].length).toBe(300); expect(tips(q.source)[0].endsWith('…')).toBe(true)
  expect(propsOf(find(panelTree(withAgent({ ...v, now: v.now + 1000 }, still.id, { title: long })), `chip-${still.id}`)!)).toEqual(p)
})

test('panel: an uncut chip has no tooltip', () => {
  const v = viewOf('hydra'), still = v.crew.agents.find(a => a.state === 'running' && !v.loops.walkers.includes(a.id))!
  const chip = find(panelTree(withAgent(v, still.id, { title: 'docs' })), `chip-${still.id}`)!, p = propsOf(chip)
  expect(chip.type).toBe('Client')
  expect(words(p.source as string)).not.toContain('…')
  expect(p.source).not.toContain('<title>')
  expect('interactive' in p).toBe(false)
})

test('panel: in the shared alert image each cut chip has its own tooltip', () => {
  const v = viewOf('both'), [need, failed] = [v.crew.agents.find(a => a.state === 'need')!, v.crew.agents.find(a => a.state === 'failed')!]
  const one = withAgent(withAgent(v, need.id, { title: 'ask', question: 'Ok?' }), failed.id, { title: 'db', reason: 'the database refused every connection the migration opened, all forty of them, for an hour' })
  const p = propsOf(find(panelTree(one), 'chips-alert')!) as ReturnType<typeof propsOf> & { interactive?: boolean }
  expect(tips(p.source)).toEqual(['db: failed · the database refused every connection the migration opened, all forty of them, for an hour'])
  expect('interactive' in p).toBe(false)
  const none = propsOf(find(panelTree(withAgent(one, failed.id, { reason: 'no db' })), 'chips-alert')!)
  expect(none.source).not.toContain('<title>'); expect('interactive' in none).toBe(false)
  // The red overflow chip lists the names it hides.
  const crowd = alertCrowd(6, 0), r = alertRow(panelTree(crowd)), hidden = crowd.crew.agents.slice(r.shown, 6).map(a => a.title).join(', ')
  expect(tips(r.p.source).at(-1)).toBe(hidden)
  expect('interactive' in r.p).toBe(false)
})

test('panel: a hostile title in a tooltip stays well-formed', () => {
  const v = viewOf('both'), need = v.crew.agents.find(a => a.state === 'need')!
  const hostile = `<b>&"\u0000 ${'y'.repeat(80)}`
  const p = propsOf(find(panelTree(withAgent(v, need.id, { title: hostile })), 'chips-alert')!)
  expect(wellFormed(p.source)).toBe(true)
  expect(tips(p.source)[0].startsWith(`&lt;b&gt;&amp;&quot; ${'y'.repeat(80)}: `)).toBe(true)
  expect(p.source).not.toContain('\u0000')
})

const colWidth = (t: El, k: string) => find(t, k)!.props!.width as number
// Since session outlives tokens (2026-11-23) its 'last turn' clause takes the cells the token count left over: the chip is its icon.
test('panel: at 60 cells the 7d warning so-what survives beside the compact chip, its icon alone', () => {
  for (const s of ['hydra', 'failed'] as const) {
    const t = panelTree(viewOf(s, { bodyColumns: 60 }))
    expect(chipOf(t)!.width).toBe(24); expect(chipOf(t)!.press).toBe('compact')
    expect(lastText(sourceOf(t, 'col-7d'))).toBe('on pace for 131%')
    expect(cols(t).reduce((a, k) => a + colWidth(t, k), 0)).toBeLessThanOrEqual(60 - 4)
  }
})

test('panel: spare width goes to the column whose clauses would drop, warn first', () => {
  const v = viewOf('hydra'), at = (stats: typeof v.stats) => panelTree(viewOf('hydra', { bodyColumns: 60, stats }))
  const sum = (t: El) => cols(t).reduce((a, k) => a + colWidth(t, k), 0)
  // Below 50%, no chip: the even share (14) holds the whole context so-what ("~7 left", 2026-12-14), and the session keeps its share.
  const roomy = at({ ...v.stats, context: { ...v.stats.context!, pct: 40 } })
  expect(colWidth(roomy, 'col-context')).toBe(14); expect(lastText(sourceOf(roomy, 'col-context'))).toBe('~7 left · 34% msgs')
  expect(colWidth(roomy, 'col-session')).toBe(14); expect(lastText(sourceOf(roomy, 'col-session'))).toBe('last turn $2.46')
  expect(lastText(sourceOf(roomy, 'col-7d'))).toBe('on pace for 131%')
  expect(sum(roomy)).toBe(60 - 4)
  // With the chip no column has slack for its word: the session keeps its clause, the amber warning its cells, the chip its icon.
  const calm = { ...v.stats, limits: v.stats.limits.map(l => (l.kind === 'seven_day' ? { ...l, ahead: false } : l)) }
  const hot = at(v.stats)
  expect(colWidth(hot, 'col-session')).toBe(14); expect(lastText(sourceOf(hot, 'col-session'))).toBe('last turn $2.46'); expect(sum(hot)).toBe(60 - 4)
  expect(chipOf(hot)!.width).toBe(24)
  expect(lastText(sourceOf(hot, 'col-7d'))).toBe('on pace for 131%')
  // Folded at 78 cells no column has slack left for the chip: the amber warning is the last to give, so the whole chip
  // would cost another column its value and the chip is its icon alone.
  const folded = (stats: typeof v.stats) => panelTree(viewOf('hydra', { bodyColumns: 78, stats, ui: { ...v.ui, size: 'gauges' } }))
  const warm = folded(v.stats), still = folded(calm)
  expect(sum(still)).toBe(78 - 4); expect(sum(warm)).toBeLessThanOrEqual(78 - 4)
  expect(lastText(sourceOf(warm, 'col-7d'))).toBe('on pace for 131%'); expect(chipOf(warm)!.width).toBe(24)
  // With the limit calm, the lowest priority column gives instead: the 7d limit, and the chip is whole.
  expect(colWidth(still, 'col-7d')).toBe(13); expect(lastText(sourceOf(still, 'col-7d'))).toBe(''); expect(words(chipOf(still)!.source)).toBe('compact')
})

test('panel: one folded agent shows its name, not "1 agents", and its state under it', () => {
  const v = viewOf('sizeGauges', { bodyColumns: 96 }), a = v.crew.agents.find(x => x.state === 'need') ?? v.crew.agents[0]
  const texts = (t: El) => [...sourceOf(t, 'mascot').matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => words(m[1]))
  const one = texts(panelTree({ ...v, crew: { ...v.crew, agents: [a] } } as typeof v))
  expect(one).not.toContain('1')
  expect(one.filter(x => x.includes(a.title.slice(0, 6))).length).toBe(1)
  expect(one.some(x => /^needs you$/.test(x))).toBe(true)
  expect(texts(panelTree(v))).toContain(String(v.crew.agents.length))
})

const lineOf = (s: StateName, bodyColumns: number) => { const v = viewOf(s, { bodyColumns }); return panelTree({ ...v, ui: { ...v.ui, size: 'line' } }) }
test('panel: at the one-line size a lone running agent reads its name and state; "next:" is for two or more', () => {
  // Too tight for 6 characters of the name: the state alone, with no separator left over.
  expect(lastText(sourceOf(lineOf('oneRunning', 52), 'mascot'))).toBe('~2m left')
  expect(lastText(sourceOf(lineOf('oneRunning', 60), 'mascot'))).not.toMatch(/^next:/)
  expect(lastText(sourceOf(lineOf('oneRunning', 96), 'mascot'))).toBe('savvy-progress implement · ~2m left')
  expect(lastText(sourceOf(lineOf('hydra', 96), 'mascot'))).toMatch(/^next: /)
  // Two or more agents: the alert reads its name too, where the row has room for it.
  expect(lastText(sourceOf(lineOf('sizeLine', 96), 'mascot'))).toBe('e2e tests needs you')
})
test('panel: the one-line row has its cells at the measured 9.1 px for the agent to read in', () => {
  // The 7d limit's ahead arrow (2026-11-23) takes 16 px: at 60 cells the name is cut, whole from 66.
  expect(lastText(sourceOf(lineOf('oneNeedsYou', 60), 'mascot'))).toBe('e2e tes… needs you')
  expect(lastText(sourceOf(lineOf('oneNeedsYou', 66), 'mascot'))).toBe('e2e tests needs you')
  expect(lastText(sourceOf(lineOf('oneRunning', 60), 'mascot'))).toMatch(/^savvy-.*… · ~2m left$/)
  // With the plan's mini bar in the row too, the name fits from 66 cells; at 60 the tail reads alone.
  expect(lastText(sourceOf(lineOf('sizeLine', 60), 'mascot'))).toBe('needs you')
  expect(lastText(sourceOf(lineOf('sizeLine', 66), 'mascot'))).toBe('e2e tests needs you')
})
test('panel: folded, a lone agent\'s column claims the cells for its whole name; the other columns keep their slots', () => {
  const value = (t: El) => words([...sourceOf(t, 'mascot').matchAll(/<text[^>]*y="35"[^>]*>(.*?)<\/text>/g)][0][1])
  const slots = { 60: ['col-context', 'col-5h', 'col-7d', 'col-agents'], 96: ['col-context', 'col-5h', 'col-7d', 'col-session', 'col-tokens', 'col-agents'] }
  for (const bodyColumns of [60, 96] as const) for (const s of ['oneNeedsYou', 'oneRunning'] as const) expect(cols(panelTree(viewOf(s, { bodyColumns })))).toEqual(slots[bodyColumns])
  // At 60 every column is at its floor: no spare cells, so the name is cut there and nothing else gives.
  expect(value(panelTree(viewOf('oneNeedsYou', { bodyColumns: 60 })))).toMatch(/^e2e te.*…$/)
  expect(value(panelTree(viewOf('oneNeedsYou', { bodyColumns: 96 })))).toBe('e2e tests')
  expect(value(panelTree(viewOf('oneRunning', { bodyColumns: 140 })))).toBe('savvy-progress implement')
})

test('panel: a lone struggling agent with a short title keeps its note whole in the folded column', () => {
  const v = viewOf('sizeGauges', { bodyColumns: 60 }), a = { ...v.crew.agents.find(x => x.state === 'running')!, title: 'a', struggling: true, tries: 3 }
  const texts = [...sourceOf(panelTree({ ...v, crew: { ...v.crew, agents: [a] } } as typeof v), 'mascot').matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => words(m[1]))
  expect(texts.some(t => t.includes('3 failed tries'))).toBe(true)
  expect(texts.some(t => t.includes('…'))).toBe(false)
})

// The main session waiting on you: a red chip first, the folded crab's face, the toggle's dot. It is never an agent.
const SESSION_Q = 'Ship the schema change behind a flag, or migrate every row now?'
// The crab's own "?" prop is a text too: left out.
const allTexts = (src: string) => [...src.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => words(m[1])).filter(t => t !== '?')
test('panel: a session need alone draws its red chip, first, pressed to open the pane', () => {
  const t = panelTree(viewOf('sessionNeed')), chips = propsOf(find(t, 'chips-alert')!)
  expect(keys(t)).toEqual(['cols', 'chips'])
  expect(chips.alt).toBe(`Claude needs you: ${SESSION_Q}`); expect(chips.press).toBe('open')
  expect(chips.source).toContain('class="red"'); expect(allTexts(chips.source)[0]).toBe('Claude')
  // With agents waiting too, the session's chip leads and counts toward the overflow.
  const crew = viewOf('sessionNeedCrew')
  expect(propsOf(find(panelTree(crew), 'chips-alert')!).alt).toBe(`Claude needs you: ${SESSION_Q}; e2e tests: Postgres or SQLite for the fixture?`)
  const narrow = propsOf(find(panelTree(viewOf('sessionNeedCrew', { bodyColumns: 36 })), 'chips-alert')!)
  expect(narrow.alt).toBe(`Claude needs you: ${SESSION_Q}; 1 more need you`); expect(narrow.press).toBe('open')
})

test('panel: folded with only a session need, the agents column reads "Claude" and "needs you", never "0 agents"', () => {
  // Armed: the idle window after a turn, where the need still beats.
  const g = gauges('sessionNeed'), t = panelTree(viewOf('sessionNeed', { ui: g.ui, armed: true })), m = propsOf(find(t, 'mascot')!)
  expect(cols(t)).toContain('col-agents')
  expect(allTexts(m.source)).toEqual(['agents', 'Claude', 'needs you']); expect(words(m.source)).not.toContain('0 agents')
  expect(m.alt).toBe('Agents: show them all. Claude needs you')
  expect(m.source).toContain(crab({ role: 'explore', prop: 'wait', walk: false, size: 'M', move: 'hop' }))
  expect(propsOf(find(t, 'toggle')!).alt).toBe('Panel: agents folded. Show one line. Claude needs you')
})

test('panel: folded, the crab dresses as the session need when it waited longest; narrow, "Claude needs you" is cut to "needs you"', () => {
  const said = new Set<string>()
  // From 34 cells, where the column has room for the tail whole.
  for (let bodyColumns = 34; bodyColumns <= 96; bodyColumns += 2) {
    const v = viewOf('sessionNeedCrew', { bodyColumns }), m = propsOf(find(panelTree({ ...v, ui: { ...v.ui, size: 'gauges' } }), 'mascot')!)
    const say = allTexts(m.source).at(-1)!
    expect(['Claude needs you', 'needs you']).toContain(say); said.add(say)
    expect(m.alt).toBe(`Agents: show them all. ${v.crew.agents.length} agents, 2 need you: Claude needs you`)
  }
  expect([...said].sort()).toEqual(['Claude needs you', 'needs you'])
  // An agent asked first: it keeps the face, and the toggle names an agent.
  const v = gauges('sessionNeedCrew'), later = { ...v.crew, sessionNeed: { question: SESSION_Q, since: NOW } }, t = panelTree({ ...v, crew: later })
  expect(propsOf(find(t, 'mascot')!).alt).toContain('e2e tests needs you')
  expect(propsOf(find(t, 'toggle')!).alt).toMatch(/\. An agent needs you$/)
})

test('panel: at the one-line size the session need shows the same face', () => {
  for (const bodyColumns of [60, 96]) {
    const t = lineOf('sessionNeed', bodyColumns), m = propsOf(find(t, 'mascot')!)
    expect(keys(find(t, 'line'))).toContain('mascot'); expect(['Claude needs you', 'needs you']).toContain(lastText(m.source))
    expect(m.alt).toBe('Agents: show them all. Claude needs you')
    expect(propsOf(find(t, 'toggle')!).alt).toBe('Panel: one line. Show everything. Claude needs you')
  }
})

test('panel: folded, one agent and an older session need: the value slot names the agent, the line under it the session need', () => {
  const v = viewOf('oneRunning'), solo = v.crew.agents[0], crew = { ...v.crew, sessionNeed: { question: SESSION_Q, since: NOW - 60_000 } }
  const named = new Set<string>()
  // From 34 cells, where the column has room for the tail whole, to a width where the name shows whole.
  for (let bodyColumns = 34; bodyColumns <= 140; bodyColumns += 2) {
    const m = propsOf(find(panelTree(viewOf('oneRunning', { crew, bodyColumns })), 'mascot')!), texts = allTexts(m.source)
    // The value slot holds the agent's name or a cut of it, never "Claude".
    expect([bodyColumns, solo.title.startsWith(texts[1].replace(/…$/, '')), ['Claude needs you', 'needs you'].includes(texts[2])]).toEqual([bodyColumns, true, true])
    expect(m.alt).toBe('Agents: show them all. 1 agent, Claude needs you'); named.add(texts[1])
  }
  expect(named.has(solo.title)).toBe(true)
})

test('panel: the session chip is not an agent, so "+N more agents" counts only the agents it hides', () => {
  const v = viewOf('sessionNeedCrew', { bodyColumns: 36 }), t = panelTree(v)
  // The alert chip holds the session and e2e (as "1 more need you"); the three running agents are the ones left.
  expect(propsOf(find(t, 'chips-alert')!).alt).toBe(`Claude needs you: ${SESSION_Q}; 1 more need you`)
  expect(propsOf(find(t, 'chip-more')!).alt).toBe(`${v.crew.agents.filter(a => a.state === 'running').length} more agents`)
})

// ---------- 2026-11-23: resets, the one-line alarm, alts that name the action, the gauges alone ----------
const withReset = (s: StateName, five: number, seven: number) => {
  const v = viewOf(s)
  return viewOf(s, { stats: { ...v.stats, limits: v.stats.limits.map(l => ({ ...l, resetsAt: l.kind === 'five_hour' ? five : seven })) } })
}
const LOCAL_NOW = NOW, IN_2H = NOW + 2 * 3_600_000
// A calm limit says first when it resets; one ahead of pace says its pace first. Narrow, the second clause drops whole.
test('panel: calm, a limit leads with its reset; ahead, with its pace', () => {
  const five = IN_2H, seven = NOW + 3 * 86_400_000, v = withReset('idle', five, seven)   // the idle fixture: 5h calm, 7d ahead
  const wide = panelTree({ ...v, bodyColumns: 140 })
  expect(words(sourceOf(wide, 'col-5h'))).toContain(`resets ${fmtReset(five, LOCAL_NOW)} · on pace for 58%`)
  expect(words(sourceOf(wide, 'col-7d'))).toContain(`on pace for 131% · resets ${fmtReset(seven, LOCAL_NOW)}`)
  expect(propsOf(imgOf(wide, 'col-5h')!).alt).toContain(`resets ${fmtReset(five, LOCAL_NOW)}`)
  const narrow = panelTree({ ...v, bodyColumns: 96 })
  expect(lastText(sourceOf(narrow, 'col-5h'))).toBe(`resets ${fmtReset(five, LOCAL_NOW)}`)
  expect(lastText(sourceOf(narrow, 'col-7d'))).toBe('on pace for 131%')
})
test('panel: a limit with no forecast yet still says when it resets', () => {
  const v = withReset('idle', IN_2H, IN_2H), t = panelTree({ ...v, stats: { ...v.stats, limits: v.stats.limits.map(l => ({ ...l, projected: null, pacePct: null })) }, bodyColumns: 140 })
  expect(words(sourceOf(t, 'col-5h'))).toContain(`resets ${fmtReset(IN_2H, LOCAL_NOW)}`)
  expect(words(sourceOf(t, 'col-5h'))).not.toContain('·')
})
test('panel: pressable columns name their action in the alt; plain ones do not', () => {
  const t = panelTree(viewOf('busy', { bodyColumns: 140 }))
  expect(propsOf(imgOf(t, 'col-context')!).alt).toMatch(/\. Runs \/context$/)
  expect(propsOf(imgOf(t, 'col-5h')!).alt).toMatch(/\. Runs \/usage$/)
  expect(propsOf(imgOf(t, 'col-session')!).alt).toMatch(/\. Opens the cost list$/)
  expect(propsOf(imgOf(t, 'col-turn')!).alt).not.toMatch(/Runs|Opens/)
  const alone = panelTree(viewOf('busy', { bodyColumns: 140, alone: true }))
  expect(propsOf(imgOf(alone, 'col-session')!).alt).not.toMatch(/Opens/)
})
const lineView = (s: StateName, over: Partial<ReturnType<typeof viewOf>> = {}) => { const v = viewOf(s, over); return panelTree({ ...v, ui: { ...v.ui, size: 'line' } }) }
test('panel: one line in alarm keeps the words and the compact press, not colour alone', () => {
  const t = lineView('context90', { bodyColumns: 96 })
  expect(propsOf(imgOf(t, 'col-context')!).alt).toContain('auto-compacts at 97%')
  const chip = imgOf(t, 'compact')
  expect(chip && propsOf(chip).press).toBe('compact')
  expect(imgOf(lineView('idle', { bodyColumns: 96 }), 'compact')).toBeUndefined()
})
// Ahead of pace is a shape as well as amber: an up arrow after the label (2026-11-23), and the pace in the alt.
test('panel: one line marks a limit ahead of pace with an up arrow and says the pace in the alt', () => {
  const ARROW = icon('ahead', 12, 's-warn'), t = lineView('limitAhead', { bodyColumns: 96 })
  expect(sourceOf(t, 'col-5h')).toContain(ARROW)
  expect(propsOf(imgOf(t, 'col-5h')!).alt).toContain('on pace for 131%')
  const v = viewOf('idle'), calm = lineView('idle', { stats: { ...v.stats, limits: v.stats.limits.map(l => ({ ...l, ahead: false, hot: true })) } })
  for (const k of ['col-5h', 'col-7d']) { const src = sourceOf(calm, k); if (src) expect(src).not.toContain(ARROW) }
})
test('panel: alone, the toggle never speaks of agents', () => {
  for (const size of ['full', 'gauges', 'line'] as const) {
    const v = viewOf('idle', { crew: EMPTY_CREW, loops: STILL, armed: false, alone: true }), alt = propsOf(find(panelTree({ ...v, ui: { ...v.ui, size } }), 'toggle')!).alt
    expect(alt).toMatch(/^Panel: (gauges|one line)/); expect(alt).not.toMatch(/agent/i)
  }
})

// The state words are never cut: only the name is, and a row too narrow for the words drops them whole. One agent,
// an alert, two or more ("next: … · ~2m left") and a struggling one ("… · 3 failed tries") alike.
test('panel: at the one-line size the agent state reads whole or not at all', () => {
  const f = viewOf('failed'), struggling = { ...f.crew, agents: f.crew.agents.filter(a => a.state !== 'failed' && a.state !== 'need').map(a => ({ ...a, helpers: [] })) }
  const views = { oneNeedsYou: null, oneRunning: null, sizeLine: null, hydra: null, helpers: null, struggling } as const
  for (const [st, crew] of Object.entries(views)) for (let w = 40; w <= 100; w++) {
    const v = viewOf(crew ? 'failed' : st as StateName, { bodyColumns: w, ...(crew ? { crew, armed: false } : {}) })
    const texts = [...sourceOf(panelTree({ ...v, ui: { ...v.ui, size: 'line' } }), 'mascot').matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => words(m[1]))
    // An ellipsis ends only a cut name: "next: savvy-…" with the time dropped whole; never "~2m…" or "needs y…".
    const cut = (t: string) => /…$/.test(t) && !(/^next: \S.{5,}…$/.test(t) && !t.includes(' · ')) || /^next:\s*$/.test(t)
    for (const t of texts) expect([st, w, t, cut(t)]).toEqual([st, w, t, false])
  }
  // A short name is never too short: whole, it stays ("next: api"), where the row has room for it.
  const h = viewOf('hydra'), short = { ...h.crew, agents: h.crew.agents.map(a => ({ ...a, title: 'api' })) }
  for (const w of [60, 64]) { const v = viewOf('hydra', { bodyColumns: w, crew: short }); expect(words(sourceOf(panelTree({ ...v, ui: { ...v.ui, size: 'line' } }), 'mascot'))).toMatch(/next: api/) }
  for (const w of [60, 76, 90]) expect(lastText(sourceOf(panelTree(viewOf('hydra', { bodyColumns: w, crew: short, ui: { ...h.ui, size: 'gauges' } })), 'mascot'))).toMatch(/api/)
  // The struggling face is the one under test there: its words are on screen when the row is wide.
  const wide = viewOf('failed', { bodyColumns: 140, crew: struggling, armed: false })
  expect(words(sourceOf(panelTree({ ...wide, ui: { ...wide.ui, size: 'line' } }), 'mascot'))).toMatch(/3 failed tries/)
})

// The count badge: in an alert, red with how many need you or failed; calm, the crew count in fg; none for a crew of 1.
const badgeOf = (src: string) => { const m = /<rect[^>]*rx="7\.5" class="(red|fg)"\/><text[^>]*>(\d+)<\/text>/.exec(src); return m ? [m[1], m[2]] : null }
test('panel: folded, the badge counts the alerts in red and the crew in fg; the alt names both numbers', () => {
  for (const size of ['gauges', 'line'] as const) {
    const at = (s: StateName, over: Partial<PanelView> = {}) => { const v = viewOf(s, over); return propsOf(find(panelTree({ ...v, ui: { ...v.ui, size } }), 'mascot')!) }
    const need = at('needsYou'), n = viewOf('needsYou').crew.agents.length
    expect([size, badgeOf(need.source)]).toEqual([size, ['red', '1']])
    expect(need.alt).toBe(`Agents: show them all. ${n} agents, 1 needs you: e2e tests needs you`)
    // Needs you and failed together: both counted; a helper and the main session count as alertsOf counts them.
    const both = viewOf('both').crew, alerts = alertsOf(both)
    expect(badgeOf(at('both').source)).toEqual(['red', String(alerts.need + alerts.failed)])
    expect(at('both').alt).toMatch(new RegExp(`^Agents: show them all\\. ${both.agents.length} agents, ${alerts.need} needs? you, ${alerts.failed} failed: `))
    const withSession = { ...both, sessionNeed: { question: 'q', since: NOW - 3_600_000 } }
    expect(badgeOf(at('both', { crew: withSession }).source)).toEqual(['red', String(alerts.need + alerts.failed + 1)])
    // Calm: the crew in fg, and the alt says only the crew.
    const calm = at('hydra'), k = viewOf('hydra').crew.agents.length
    expect(badgeOf(calm.source)).toEqual(['fg', String(k)]); expect(calm.alt).toMatch(new RegExp(`^Agents: show them all\\. ${k} agents, next: `))
    // A crew of 1 shows no badge, alert or not.
    expect(badgeOf(at('oneNeedsYou').source)).toBeNull()
  }
})

// Background work: the folded agents column and, at full size, one muted chip; neither is an agent.
type BgCrew = NonNullable<Crew['background']>
const SAMPLE: BgCrew = { running: 2, waiting: 2, failed: 1, next: { kind: 'wakeup', nextAt: NOW + 7 * 60_000 }, lead: 'wakeup' }
const bgOnly = (size: 'full' | 'gauges' | 'line', background: BgCrew = SAMPLE, bodyColumns = 96) => {
  const v = viewOf('idle'); return viewOf('idle', { crew: { ...v.crew, background }, ui: { ...v.ui, size }, bodyColumns })
}
test('panel: with background work alone, the folded column reads its lead icon, the active count, then failed and next', () => {
  const t = panelTree(bgOnly('gauges')), m = propsOf(find(t, 'mascot')!)
  expect(cols(t)).toContain('col-agents'); expect(m.press).toBe('open')
  expect(words(m.source)).toBe('background41 failed · next 7m'); expect(m.source).toContain(icon('wakeup', 12, 's-muted'))
  expect(m.alt).toBe('Agents: show them all. 4 background tasks running or waiting, 1 failed, next: wakeup in 7m')
  expect(m.source).not.toMatch(/animation|infinite/); expect(m.source).not.toContain('class="red"'); expect(m.source).not.toContain('crispEdges')
  const failedOnly = propsOf(find(panelTree(bgOnly('gauges', { running: 0, waiting: 0, failed: 1, lead: 'failed' })), 'mascot')!)
  expect(words(failedOnly.source)).toBe('background11 failed'); expect(failedOnly.source).toContain(icon('cross', 12, 's-er'))
  expect(failedOnly.alt).toBe('Agents: show them all. 1 failed background task')
  const cron = propsOf(find(panelTree(bgOnly('gauges', { running: 0, waiting: 1, failed: 0, lead: 'cron' })), 'mascot')!)
  expect(words(cron.source)).toBe('background1running or waiting'); expect(cron.source).toContain(icon('cron', 12, 's-muted'))
  expect(panelLoopCount(bgOnly('gauges'))).toBe(0)
})
test('panel: at one line, background work alone shows its lead icon and "4 tasks · next 7m · 1 failed", the failed clause last', () => {
  const m = propsOf(find(panelTree(bgOnly('line')), 'mascot')!)
  expect(words(m.source)).toBe('4 tasks · next 7m · 1 failed');
  // One task takes the singular.
  expect(words(propsOf(find(panelTree(bgOnly('line', { running: 1, waiting: 0, failed: 0, lead: 'shell' })), 'mascot')!).source)).toBe('1 task'); expect(m.press).toBe('open'); expect(m.source).toContain(icon('wakeup', 12, 's-muted'))
})
test('panel: at full size, background work alone draws one muted chip: running, what fires next, failed; an agent chip or a session need replaces it', () => {
  const chipOf = (b: BgCrew, now = NOW, bodyColumns = 96) => propsOf(find(panelTree({ ...bgOnly('full', b, bodyColumns), now }), 'chip-background')!)
  const chip = chipOf(SAMPLE)
  expect(chip.press).toBe('open'); expect(words(chip.source)).toBe('2 running · wakeup in 7m · 1 failed'); expect(chip.alt).toBe('2 running, wakeup in 7m, 1 failed')
  expect(chip.source).toContain('class="wash"'); expect(chip.source).not.toMatch(/class="red"|pulse/)
  expect(words(chipOf(SAMPLE, NOW + 8 * 60_000).source)).toBe('2 running · wakeup due · 1 failed')
  expect(words(chipOf({ running: 0, waiting: 1, failed: 0, lead: 'cron' }).source)).toBe('1 waiting')
  expect(words(chipOf({ running: 0, waiting: 0, failed: 1, lead: 'failed' }).source)).toBe('1 failed')
  expect(words(chipOf({ running: 3, waiting: 0, failed: 0, lead: 'shell' }).source)).toBe('3 running')
  const crewed = viewOf('hydra')
  expect(find(panelTree({ ...crewed, crew: { ...crewed.crew, background: SAMPLE } }), 'chip-background')).toBeUndefined()
  const s = viewOf('sessionNeed')
  expect(find(panelTree({ ...s, crew: { ...s.crew, background: SAMPLE } }), 'chip-background')).toBeUndefined()
  expect(find(panelTree(viewOf('idle')), 'chip-background')).toBeUndefined()
})
test('panel: narrow, background words drop whole from the right and the failed clause stays; at one line the icon stands bare last', () => {
  const line = ['4 tasks · next 7m · 1 failed', '4 tasks · 1 failed', '1 failed', ''], chip = ['2 running · wakeup in 7m · 1 failed', '2 running · 1 failed', '2 · 1 failed']
  const seen = new Set<string>()
  for (let bodyColumns = 28; bodyColumns <= 120; bodyColumns++) {
    const l = words(propsOf(find(panelTree(bgOnly('line', SAMPLE, bodyColumns)), 'mascot')!).source)
    expect(`${bodyColumns}: ${line.includes(l)}`).toBe(`${bodyColumns}: true`); seen.add(l)
    const c = words(propsOf(find(panelTree(bgOnly('full', SAMPLE, bodyColumns)), 'chip-background')!).source)
    expect(`${bodyColumns}: ${chip.includes(c)}`).toBe(`${bodyColumns}: true`)
  }
  expect(seen.size).toBeGreaterThan(1)
  for (const bodyColumns of [60, 96]) {
    const g = words(propsOf(find(panelTree(bgOnly('gauges', SAMPLE, bodyColumns)), 'mascot')!).source)
    expect(g).toMatch(/1 failed/)
  }
})
test('panel: from 40 to 120 cells the folded column draws its "background" label whole', () => {
  const states: [string, BgCrew][] = [['a wakeup alone', { running: 0, waiting: 1, failed: 0, next: { kind: 'wakeup', nextAt: NOW + 7 * 60_000 }, lead: 'wakeup' }],
    ['failed only', { running: 0, waiting: 0, failed: 1, lead: 'failed' }], ['2 running, 1 failed', { running: 2, waiting: 0, failed: 1, lead: 'shell' }]]
  const cut: string[] = []
  for (const [name, b] of states) for (let bodyColumns = 40; bodyColumns <= 120; bodyColumns++) {
    const m = find(panelTree(bgOnly('gauges', b, bodyColumns)), 'mascot')
    if (!m || !propsOf(m).source.includes('>background</text>')) cut.push(`${name} ${bodyColumns}`)
  }
  expect(cut).toEqual([])
})

test('panel: caught errors are counted in the toggle\'s alt with the first one, before any alert, and none says nothing', () => {
  const v = viewOf('hydra'), alt = (faults?: PanelFaults) => propsOf(find(panelTree({ ...v, ...(faults ? { faults } : {}) }), 'toggle')!).alt
  expect(alt()).not.toMatch(/error/)
  expect(alt({ count: 1, site: 'boot: store', message: 'store down' })).toBe(`${alt()}. 1 error caught, first in boot: store: store down`)
  const long = alt({ count: 4, site: 'tool.call', message: `a\nb ${'x'.repeat(80)}` }), said = long.slice(`${alt()}. 4 errors caught, first in tool.call: `.length)
  expect(long.startsWith(`${alt()}. 4 errors caught, first in tool.call: a b x`)).toBe(true); expect(said.endsWith('…')).toBe(true); expect(said.length).toBeLessThanOrEqual(60)
  const f = viewOf('failed'), folded = { ...f, ui: { ...f.ui, size: 'gauges' as const }, faults: { count: 2, site: 'tick', message: 'x' } }
  expect(propsOf(find(panelTree(folded), 'toggle')!).alt).toBe('Panel: agents folded. Show one line. 2 errors caught, first in tick: x. An agent failed')
})

// The 70% band is amber and a word (2026-12-14): the label reads "context · filling" and the alts say it. Alarm keeps its own words.
test('panel: from 70% the context column says "filling" in words, not colour alone', () => {
  const label = (t: El) => words([...sourceOf(t, 'col-context').matchAll(/<text[^>]*y="11"[^>]*>(.*?)<\/text>/g)][0]?.[1] ?? '')
  const alt = (t: El) => propsOf(imgOf(t, 'col-context')!).alt
  const calm = atContext(69.4), warm = atContext(69.6), alarm = atContext(92, true)
  expect(label(calm)).toBe('context'); expect(alt(calm)).not.toContain('filling')
  expect(label(warm)).toBe('context · filling'); expect(alt(warm)).toMatch(/^context: 70%, filling, /)
  expect(label(alarm)).toBe('context'); expect(alt(alarm)).not.toContain('filling'); expect(alt(alarm)).toContain('auto-compacts at 97%')
  const line = (pct: number, alarm = false) => { const v = viewOf('hydra'); return lineView('hydra', { stats: { ...v.stats, context: { ...v.stats.context!, pct, alarm } } }) }
  expect(alt(line(75))).toMatch(/^context: 75%, filling, /); expect(alt(line(60))).not.toContain('filling'); expect(alt(line(92, true))).not.toContain('filling')
})

// The grey base arc is the share that is not messages: the alt and a tooltip say so, the drawing is unchanged.
test('panel: the context column explains its grey arc in its alt and a tooltip', () => {
  const t = panelTree(viewOf('hydra')), img = propsOf(imgOf(t, 'col-context')!)
  const split = '58% used: 34% messages, 24% system, tools and memory'
  expect(img.alt).toBe(`context: 58%, about 7 turns left · 34% msgs. ${split}. Runs /context`)
  expect(img.source).toContain(`<title>${split}</title>`)
  expect(propsOf(imgOf(lineView('hydra'), 'col-context')!).alt).toContain(split)
  const v = viewOf('hydra'), bare = panelTree(viewOf('hydra', { stats: { ...v.stats, context: { ...v.stats.context!, msgsPct: null } } }))
  expect(propsOf(imgOf(bare, 'col-context')!).alt).not.toContain('messages'); expect(sourceOf(bare, 'col-context')).not.toContain('<title>')
})

// Folded at 28 to 31 cells the whole chip took the agents column down to 4 to 7 cells, cutting its label and its
// "needs you": the agents column has a label and count too, so there the chip is its icon alone (2026-12-14).
test('panel: the whole chip never costs the folded agents column its label, count or alert', () => {
  const v = viewOf('sizeGauges')
  const at = (bodyColumns: number, pct = 60) => panelTree(viewOf('sizeGauges', { bodyColumns, stats: { ...v.stats, context: { ...v.stats.context!, pct, alarm: pct >= 90 } } }))
  const texts = (t: El, key: string) => [...sourceOf(t, key).matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => words(m[1] ?? ''))
  expect(chipOf(at(30))!.width).toBe(24)
  for (let bodyColumns = 28; bodyColumns <= 60; bodyColumns++) for (const pct of [60, 92, 98]) {
    if (bodyColumns < 29 && pct === 92) continue   // 28 cells hold the agents head or "auto-compacts at 97%", not both
    const t = at(bodyColumns, pct), seen = texts(t, 'col-agents')
    expect([bodyColumns, pct, seen[0], seen.includes('4'), seen.some(x => x.endsWith('needs you'))]).toEqual([bodyColumns, pct, 'agents', true, true])
    // Folded with the chip its icon alone, the agents column lends the alarm the cells above its head: the alarm keeps its words.
    if (pct >= 90) expect([bodyColumns, pct, texts(t, 'col-context').at(-1)]).toEqual([bodyColumns, pct, pct === 92 ? 'auto-compacts at 97%' : 'compacts next turn'])
  }
})

// After a press the chip looks sent until the compaction is read; a failed one shows a cross in er. The word and the width
// never change, and nothing loops (2026-12-14).
test('panel: the compact chip looks sent after a press, and failed when the compact failed', () => {
  const v = viewOf('hydra')
  const chipAt = (compact: PanelView['compact'], alarm = false, bodyColumns = 96) =>
    chipOf(panelTree(viewOf('hydra', { bodyColumns, compact, stats: { ...v.stats, context: { ...v.stats.context!, pct: alarm ? 92 : 60, alarm } } })))!
  const rest = chipAt(undefined), sent = chipAt('sent'), done = chipAt('compacted', true), failed = chipAt({ failed: 'nothing to compact' }, true)
  for (const c of [sent, done, failed]) {
    expect([c.width, words(c.source), c.press]).toEqual([rest.width, 'compact', 'compact'])
    expect(c.source).not.toContain('animation')
  }
  for (const c of [sent, done]) {
    expect(c.source).toContain(icon('check', 12, 's-muted')); expect(c.source).not.toContain('squeeze')
    expect(c.source).toContain('opacity=".55"'); expect(c.source).toContain('class="wash"'); expect(c.hover).toBeUndefined()
  }
  expect(sent.alt).toBe('Compact sent'); expect(done.alt).toBe('Compacted, waiting for the next reading')
  expect(failed.source).toContain(icon('cross', 12, 's-er')); expect(failed.source).toContain('class="needTint"'); expect(failed.source).not.toContain('opacity')
  expect(failed.alt).toBe('Compact failed: nothing to compact. Runs /compact again'); expect(failed.hover).toBe(true)
  // A reason's own full stop is not doubled.
  expect(chipAt({ failed: 'The conversation changed. Try again.' }).alt).toBe('Compact failed: The conversation changed. Try again. Runs /compact again')
  // The hover wash is drawn at the chip's own rect, never over the transparent band.
  const hover = (c: { hoverSource?: string }) => c.hoverSource ?? ''
  expect(hover(rest)).toMatch(/<rect x="0" y="0" width="[\d.]+" height="18" rx="6" class="wash"\/><rect x="0" y="0" width="[\d.]+" height="18" rx="6" class="wash"\/>/)
  expect(hover(failed)).toContain('class="needTint"/><rect x="0" y="0"'); expect(hover(sent)).toBe('')
  expect(chipAt({ failed: 'refused' }).source).toMatch(/<text class="er"[^>]*font-weight="600">compact</)
  // The icon alone takes the same states, in the narrow column and on the line.
  expect(chipAt('sent', false, 30).source).toContain(icon('check', 12, 's-muted'))
  const line = lineView('context90', { compact: { failed: 'refused' } }), lineChip = propsOf(imgOf(line, 'compact')!)
  expect(lineChip.source).toContain(icon('cross', 12, 's-er')); expect(lineChip.alt).toBe('Compact failed: refused. Runs /compact again')
})

// The chip is drawn 18 tall but pressed on a 24 by 24 target at least: transparent below it in the column (its Box stays at
// top 1, so the drawing does not move), centred on the line.
test('panel: the compact chip is a 24 unit hit target around the drawn 18 unit chip', () => {
  for (const [t, y] of [[atContext(60), 0], [atContext(60, false, 30), 0], [lineView('context90'), 3]] as const) {
    const chip = propsOf(imgOf(t, 'compact')!) as ReturnType<typeof propsOf> & { height: number }
    expect([chip.height, chip.width >= 24]).toEqual([24, true])
    expect(chip.source).toContain(`<g transform="translate(0 ${y})"><rect x="0" y="0" width=`)
    expect(chip.source).toMatch(/<rect x="0" y="0" width="[\d.]+" height="18" rx="6"/)
  }
  expect(find(find(atContext(60), 'col-context')!, 'compact-at')!.props).toMatchObject({ top: 1 })
})
