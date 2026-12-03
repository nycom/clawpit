type Log = (...a: unknown[]) => void
// The engine's types name no console, and a runtime without one logs nothing rather than throwing.
const stderr: Log = (...a) => (globalThis as { console?: { error?: Log } }).console?.error?.(...a)

// The errors a hook catches so the session goes on: each one is counted, for the panel toggle's alt, and the first one at
// each call site is logged, so a hook that keeps failing shows once in the log, not on every call.
export const faultsOf = (plugin: string, log: Log = stderr) => {
  const seen = new Set<string>()
  let count = 0
  return {
    fault: (site: string, err: unknown) => { count += 1; if (!seen.has(site)) { seen.add(site); log(`${plugin}: ${site}:`, err) } },
    count: () => count,
  }
}
