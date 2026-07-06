import { connect } from 'node:net'

const POLL_INTERVAL_MS = 500
const HEALTHY_TIMEOUT_MS = 120_000
const PROBE_TIMEOUT_MS = 1_000

/** True when something is already listening on the port (a conflict at launch). */
export function probePort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (listening: boolean): void => {
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(PROBE_TIMEOUT_MS, () => done(false))
    socket.on('connect', () => done(true))
    socket.on('error', () => done(false))
  })
}

/**
 * Polls until the target counts as healthy: a 2xx response from the health
 * path, or — when the recipe declares none — anything accepting connections on
 * the port. Rejects with a human-readable message on timeout or abort.
 */
export async function waitForHealthy(
  port: number,
  healthPath: string | null,
  signal: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + HEALTHY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Error('Health check cancelled')
    if (await isHealthy(port, healthPath)) return
    await sleep(POLL_INTERVAL_MS, signal)
  }
  const check = healthPath ? `respond at ${healthPath}` : `listen on port ${port}`
  throw new Error(
    `The app did not ${check} within ${HEALTHY_TIMEOUT_MS / 60_000} minutes of starting`,
  )
}

async function isHealthy(port: number, healthPath: string | null): Promise<boolean> {
  if (healthPath === null) return probePort(port)
  try {
    const path = healthPath.startsWith('/') ? healthPath : `/${healthPath}`
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS * 2),
    })
    return response.ok
  } catch {
    return false
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done)
  })
}
