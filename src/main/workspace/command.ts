import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export interface CommandResult {
  /** Exit code; null when the process was killed or failed to start. */
  code: number | null
  /** Combined stdout+stderr, capped to the trailing bytes. */
  output: string
}

export interface RunOptions {
  cwd?: string
  onLine?: (line: string) => void
  signal?: AbortSignal
}

export interface CommandRunner {
  run(command: string, args: string[], options?: RunOptions): Promise<CommandResult>
}

const OUTPUT_CAP = 8_192

// GUI-launched macOS apps inherit a minimal PATH that misses Homebrew and
// pnpm's install locations, so git/pnpm would be "not found" outside a
// terminal. GIT_TERMINAL_PROMPT keeps git from hanging on a credential prompt
// no one can see.
export function commandEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  const extras = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(homedir(), 'Library', 'pnpm'),
    join(homedir(), '.local', 'share', 'pnpm'),
  ]
  const parts = (env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const extra of extras) {
    if (!parts.includes(extra)) parts.push(extra)
  }
  env.PATH = parts.join(delimiter)
  return env
}

export function createCommandRunner(): CommandRunner {
  return {
    run(command, args, options = {}) {
      return new Promise((resolve) => {
        const child = spawn(command, args, {
          cwd: options.cwd,
          env: commandEnv(),
          signal: options.signal,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        let pending = ''
        const consume = (chunk: Buffer): void => {
          const text = chunk.toString()
          output = (output + text).slice(-OUTPUT_CAP)
          pending += text
          const lines = pending.split(/\r?\n/)
          pending = lines.pop() ?? ''
          for (const line of lines) {
            if (line.trim()) options.onLine?.(line)
          }
        }
        child.stdout.on('data', consume)
        child.stderr.on('data', consume)
        // A promise settles once, so double resolution when 'error' is
        // followed by 'close' is harmless.
        child.on('error', (error) => resolve({ code: null, output: output || error.message }))
        child.on('close', (code) => {
          if (pending.trim()) options.onLine?.(pending)
          resolve({ code, output })
        })
      })
    },
  }
}
