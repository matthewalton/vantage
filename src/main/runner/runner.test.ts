import { describe, expect, it, vi } from 'vitest'

import type { RecipeTarget, RunnerEvent } from '../../shared/types'
import type { CommandResult, CommandRunner } from '../workspace/command'
import type { ProcessExit, RunningProcess, StartProcessOptions } from './process'
import { Runner, type RunnerDeps } from './runner'

const REPO = 'octo/app'
const NUMBER = 7
const WORKTREE = '/tmp/vantage-worktrees/octo--app-pr-7'
const WEB_DIR = `${WORKTREE}/apps/web`

const TARGET: RecipeTarget = {
  name: 'web',
  workspace: 'web',
  start: 'pnpm dev',
  port: 3000,
  health: '/healthz',
  seed: null,
  credentials: null,
  services: [],
}

interface Call {
  command: string
  args: string[]
  cwd?: string
}

interface FakeProcess extends RunningProcess {
  command: string
  options: StartProcessOptions
  /** Simulates the process exiting on its own. */
  exit(code: number | null): void
  kill: ReturnType<typeof vi.fn<() => Promise<void>>>
}

function makeProcess(command: string, options: StartProcessOptions): FakeProcess {
  let resolveExit!: (exit: ProcessExit) => void
  const exited = new Promise<ProcessExit>((resolve) => {
    resolveExit = resolve
  })
  return {
    command,
    options,
    exited,
    exit: (code) => resolveExit({ code }),
    kill: vi.fn(async () => resolveExit({ code: null })),
  }
}

type Responder = (call: Call) => Partial<CommandResult> | undefined

function makeRunner(overrides: Partial<RunnerDeps> = {}, respond?: Responder) {
  const calls: Call[] = []
  const processes: FakeProcess[] = []
  const events: RunnerEvent[] = []
  const commands: CommandRunner = {
    run: async (command, args, options = {}) => {
      const call = { command, args, cwd: options.cwd }
      calls.push(call)
      const result = respond?.(call)
      const output = result?.output ?? ''
      if (output && options.onLine) {
        for (const line of output.split('\n')) {
          if (line.trim()) options.onLine(line)
        }
      }
      return { code: result?.code === undefined ? 0 : result.code, output }
    },
  }
  const runner = new Runner({
    commands,
    startProcess: (command, options) => {
      const child = makeProcess(command, options)
      processes.push(child)
      return child
    },
    workspaceDir: vi.fn(async (_worktree, workspace) =>
      workspace === 'web' ? WEB_DIR : null,
    ),
    probePort: vi.fn(async () => false),
    waitForHealthy: vi.fn(async () => {}),
    onEvent: (event) => events.push(event),
    ...overrides,
  })
  return { runner, calls, processes, events }
}

function phases(events: RunnerEvent[]): string[] {
  const seen: string[] = []
  for (const event of events) {
    if (seen.at(-1) !== event.state.phase) seen.push(event.state.phase)
  }
  return seen
}

function lastState(events: RunnerEvent[]) {
  return events.at(-1)?.state
}

describe('start', () => {
  it('starts the dev server in the workspace directory and reports healthy with the url', async () => {
    const { runner, processes, events } = makeRunner()

    await runner.start(REPO, NUMBER, WORKTREE, TARGET)

    expect(processes).toHaveLength(1)
    expect(processes[0].command).toBe('pnpm dev')
    expect(processes[0].options.cwd).toBe(WEB_DIR)
    expect(lastState(events)).toEqual({
      phase: 'healthy',
      target: 'web',
      url: 'http://localhost:3000',
      log: [],
    })
  })

  it('skips the services phase entirely when the target declares none', async () => {
    const { runner, calls, events } = makeRunner()

    await runner.start(REPO, NUMBER, WORKTREE, TARGET)

    expect(calls.filter((call) => call.command === 'docker')).toEqual([])
    expect(phases(events)).toEqual(['starting', 'healthy'])
  })

  it('brings declared services up with docker compose in the worktree first', async () => {
    const { runner, calls, events } = makeRunner()

    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db', 'redis'] })

    expect(calls).toEqual([
      {
        command: 'docker',
        args: ['compose', 'up', '-d', 'db', 'redis'],
        cwd: WORKTREE,
      },
    ])
    expect(phases(events)).toEqual(['starting-services', 'starting', 'healthy'])
  })

  it('fails with the output tail when the services do not come up', async () => {
    const { runner, events, processes } = makeRunner({}, (call) =>
      call.command === 'docker' && call.args.includes('up')
        ? { code: 1, output: 'no such service: db' }
        : undefined,
    )

    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db'] })

    const state = lastState(events)
    expect(state?.phase).toBe('failed')
    expect(state?.phase === 'failed' && state.message).toContain('db services failed')
    expect(state?.phase === 'failed' && state.message).toContain('no such service')
    expect(processes).toHaveLength(0)
  })

  it('fails fast on a port conflict without starting anything', async () => {
    const { runner, events, processes, calls } = makeRunner({ probePort: async () => true })

    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db'] })

    const state = lastState(events)
    expect(state?.phase).toBe('failed')
    expect(state?.phase === 'failed' && state.message).toContain('Port 3000 is already in use')
    expect(processes).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('fails when the recipe names a workspace the branch does not have', async () => {
    const { runner, events, processes } = makeRunner()

    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, workspace: 'ghost' })

    const state = lastState(events)
    expect(state?.phase).toBe('failed')
    expect(state?.phase === 'failed' && state.message).toContain('"ghost"')
    expect(processes).toHaveLength(0)
  })

  it('streams dev server output into the state log', async () => {
    let ready!: () => void
    const healthy = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { runner, processes, events } = makeRunner({ waitForHealthy: () => healthy })

    const starting = runner.start(REPO, NUMBER, WORKTREE, TARGET)
    await vi.waitFor(() => expect(processes).toHaveLength(1))
    processes[0].options.onLine('ready on port 3000')
    ready()
    await starting

    const state = lastState(events)
    expect(state?.phase).toBe('healthy')
    expect(state?.phase === 'healthy' && state.log).toEqual(['ready on port 3000'])
  })

  it('fails when the dev server exits before becoming healthy', async () => {
    const { runner, processes, events } = makeRunner({
      waitForHealthy: (_port, _health, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Health check cancelled')))
        }),
    })

    const starting = runner.start(REPO, NUMBER, WORKTREE, TARGET)
    await vi.waitFor(() => expect(processes).toHaveLength(1))
    processes[0].exit(1)
    await starting

    const state = lastState(events)
    expect(state?.phase).toBe('failed')
    expect(state?.phase === 'failed' && state.message).toContain(
      'exited before the app became healthy',
    )
    expect(state?.phase === 'failed' && state.message).toContain('exit code 1')
  })

  it('kills the dev server and reports the reason when health times out', async () => {
    const { runner, processes, events } = makeRunner({
      waitForHealthy: async () => {
        throw new Error('The app did not respond at /healthz within 2 minutes of starting')
      },
    })

    await runner.start(REPO, NUMBER, WORKTREE, TARGET)

    const state = lastState(events)
    expect(state?.phase).toBe('failed')
    expect(state?.phase === 'failed' && state.message).toContain('did not respond at /healthz')
    expect(processes[0].kill).toHaveBeenCalled()
  })

  it('reports a crash after the app was healthy', async () => {
    const { runner, processes, events } = makeRunner()
    await runner.start(REPO, NUMBER, WORKTREE, TARGET)
    expect(lastState(events)?.phase).toBe('healthy')

    processes[0].exit(137)
    await vi.waitFor(() => expect(lastState(events)?.phase).toBe('failed'))

    const state = lastState(events)
    expect(state?.phase === 'failed' && state.message).toContain('stopped unexpectedly')
    expect(state?.phase === 'failed' && state.message).toContain('exit code 137')
  })

  it('tears the previous run down before relaunching', async () => {
    const { runner, processes, calls } = makeRunner()
    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db'] })
    calls.length = 0

    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db'] })

    expect(processes[0].kill).toHaveBeenCalled()
    expect(calls.map((call) => call.args.join(' '))).toEqual([
      'compose down',
      'compose up -d db',
    ])
  })
})

describe('stop', () => {
  it('kills the dev server, brings services down, and ends idle', async () => {
    const { runner, processes, calls, events } = makeRunner()
    await runner.start(REPO, NUMBER, WORKTREE, { ...TARGET, services: ['db'] })
    calls.length = 0

    await runner.stop(REPO, NUMBER)

    expect(processes[0].kill).toHaveBeenCalled()
    expect(calls).toEqual([{ command: 'docker', args: ['compose', 'down'], cwd: WORKTREE }])
    expect(lastState(events)).toEqual({ phase: 'idle' })
  })

  it('does not report the kill as a crash', async () => {
    const { runner, events } = makeRunner()
    await runner.start(REPO, NUMBER, WORKTREE, TARGET)

    await runner.stop(REPO, NUMBER)
    await new Promise((resolve) => setTimeout(resolve))

    expect(phases(events)).toEqual(['starting', 'healthy', 'idle'])
  })

  it('is a no-op for a PR that never started', async () => {
    const { runner, events } = makeRunner()

    await runner.stop(REPO, NUMBER)

    expect(events).toEqual([])
  })
})

describe('currentUrl', () => {
  it('exposes the url only while healthy', async () => {
    const { runner } = makeRunner()
    expect(runner.currentUrl(REPO, NUMBER)).toBeNull()

    await runner.start(REPO, NUMBER, WORKTREE, TARGET)
    expect(runner.currentUrl(REPO, NUMBER)).toBe('http://localhost:3000')

    await runner.stop(REPO, NUMBER)
    expect(runner.currentUrl(REPO, NUMBER)).toBeNull()
  })
})

describe('disposeAll', () => {
  it('stops every running target', async () => {
    const { runner, processes } = makeRunner()
    await runner.start(REPO, NUMBER, WORKTREE, TARGET)
    await runner.start(REPO, 8, WORKTREE, TARGET)

    await runner.disposeAll()

    expect(processes).toHaveLength(2)
    for (const child of processes) expect(child.kill).toHaveBeenCalled()
  })
})
