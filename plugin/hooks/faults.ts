type Log = (line: string) => void
// The engine's types name no console, and a runtime without one logs nothing rather than throwing.
export const stderr: Log = line => (globalThis as { console?: { error?: Log } }).console?.error?.(line)
const textOf = (err: unknown, stack: boolean) => (err instanceof Error ? (stack && err.stack) || err.message : String(err))

// The errors a hook catches so the session goes on: each one is counted, the first is kept for the panel toggle's alt,
// and the first at each call site is logged, so a hook that keeps failing logs once, not on every call.
export const faultsOf = (plugin: string, log: Log = stderr) => {
  const seen = new Set<string>()
  let count = 0, first: { site: string; message: string } | null = null
  const fault = (site: string, err: unknown) => {
    count += 1
    first ??= { site, message: textOf(err, false) }
    if (!seen.has(site)) { seen.add(site); log(`${plugin}: ${site}: ${textOf(err, true)}`) }
  }
  // An API an older CLI lacks throws a TypeError at the call (as /clawpit-setup reads $.ui.ask): expected, so no fault.
  const unlessAbsent = (site: string, err: unknown) => { if (!(err instanceof TypeError)) fault(site, err) }
  return { fault, unlessAbsent, summary: () => (first ? { count, ...first } : null) }
}
