/** Waits until a test's server answers (a busy machine takes longer to start it than any fixed pause). */
export async function ready(server, port) {
  for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
    if (server.exitCode !== null || server.signalCode) throw new Error(`the test server stopped while starting (is port ${port} in use?)`)
    const ok = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)
    if (ok) return
  }
  throw new Error(`the test server on port ${port} didn't answer within 30 seconds`)
}
