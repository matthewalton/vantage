import { spawn } from 'node:child_process'

import { commandEnv } from '../workspace/command'

/** How long a SIGTERM'd dev server gets to exit before the group is SIGKILLed. */
const KILL_GRACE_MS = 5_000

export interface ProcessExit {
  /** Exit code; null when the process was killed by a signal or failed to spawn. */
  code: number | null
}

export interface RunningProcess {
  /** Settles (never rejects) once the process has exited, however that happened. */
  exited: Promise<ProcessExit>
  /** Terminates the whole process group; resolves once the process is gone. */
  kill(): Promise<void>
}

export interface StartProcessOptions {
  cwd: string
  onLine(line: string): void
}

export type StartProcess = (command: string, options: StartProcessOptions) => RunningProcess

/**
 * Starts a long-lived shell command (a dev server) in its own process group,
 * so killing it also kills whatever children the command spawned — package
 * managers routinely exec the real server as a child, and killing only the
 * shell would leak it.
 */
export const startShellProcess: StartProcess = (command, options) => {
  const child = spawn('/bin/sh', ['-c', command], {
    cwd: options.cwd,
    env: commandEnv(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let pending = ''
  const consume = (chunk: Buffer): void => {
    pending += chunk.toString()
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) options.onLine(line)
    }
  }
  child.stdout.on('data', consume)
  child.stderr.on('data', consume)

  const exited = new Promise<ProcessExit>((resolve) => {
    child.on('error', (error) => {
      options.onLine(error.message)
      resolve({ code: null })
    })
    child.on('close', (code) => {
      if (pending.trim()) options.onLine(pending)
      resolve({ code })
    })
  })

  const signalGroup = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, signal)
    } catch {
      // The group is already gone; 'close' has fired or is about to.
    }
  }

  return {
    exited,
    kill: () =>
      new Promise((resolve) => {
        signalGroup('SIGTERM')
        const timer = setTimeout(() => signalGroup('SIGKILL'), KILL_GRACE_MS)
        void exited.then(() => {
          clearTimeout(timer)
          resolve()
        })
      }),
  }
}
