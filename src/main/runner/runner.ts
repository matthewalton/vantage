import type { RecipeTarget, RunnerEvent, RunnerState } from '../../shared/types'
import type { CommandResult, CommandRunner } from '../workspace/command'
import type { RunningProcess, StartProcess } from './process'

export interface RunnerDeps {
  commands: CommandRunner
  startProcess: StartProcess
  /** Absolute directory of the named workspace package; null when it doesn't exist. */
  workspaceDir(worktreePath: string, workspace: string): Promise<string | null>
  /** True when something is already listening on the port. */
  probePort(port: number): Promise<boolean>
  /** Resolves once the target is healthy; rejects on timeout or abort. */
  waitForHealthy(port: number, health: string | null, signal: AbortSignal): Promise<void>
  onEvent(event: RunnerEvent): void
}

const LOG_CAP = 300

interface Entry {
  repo: string
  number: number
  state: RunnerState
  abort: AbortController | null
  process: RunningProcess | null
  /** Worktree whose docker-compose services we started; null when none are up. */
  servicesWorktree: string | null
  /** All work for one PR runs through this chain, mirroring WorkspaceManager,
   * so a stop enqueued behind a start can never race the launch it undoes. */
  queue: Promise<void>
}

/**
 * Owns the live app behind the review pane: per open PR it brings up the
 * target's docker-compose services, runs the recipe's start command in the
 * target's workspace inside the worktree, polls until healthy, and watches for
 * crashes. stop() guarantees the no-leaked-processes half of PR teardown: the
 * dev server's whole process group dies and the services come down.
 */
export class Runner {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly deps: RunnerDeps) {}

  /** Launches (or relaunches) the target; progress arrives via onEvent. */
  start(repo: string, number: number, worktreePath: string, target: RecipeTarget): Promise<void> {
    const entry = this.entry(repo, number)
    entry.abort?.abort()
    const abort = new AbortController()
    entry.abort = abort
    return this.enqueue(entry, async () => {
      await this.teardown(entry)
      await this.runStart(entry, worktreePath, target, abort.signal)
    })
  }

  /** Kills the dev server and services; safe when nothing is running. */
  stop(repo: string, number: number): Promise<void> {
    const entry = this.entries.get(keyOf(repo, number))
    if (!entry) return Promise.resolve()
    entry.abort?.abort()
    entry.abort = null
    return this.enqueue(entry, async () => {
      await this.teardown(entry)
      entry.state = { phase: 'idle' }
      this.deps.onEvent({ repo: entry.repo, number: entry.number, state: entry.state })
    })
  }

  /** The healthy app's URL, for attaching the embedded live view. */
  currentUrl(repo: string, number: number): string | null {
    const state = this.entries.get(keyOf(repo, number))?.state
    return state?.phase === 'healthy' ? state.url : null
  }

  /** The healthy app's recipe target name; null while nothing is running. */
  currentTarget(repo: string, number: number): string | null {
    const state = this.entries.get(keyOf(repo, number))?.state
    return state?.phase === 'healthy' ? state.target : null
  }

  /** Stops every running target; called when the app quits. */
  async disposeAll(): Promise<void> {
    await Promise.all(
      [...this.entries.values()].map((entry) => this.stop(entry.repo, entry.number)),
    )
  }

  private entry(repo: string, number: number): Entry {
    const key = keyOf(repo, number)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        repo,
        number,
        state: { phase: 'idle' },
        abort: null,
        process: null,
        servicesWorktree: null,
        queue: Promise.resolve(),
      }
      this.entries.set(key, entry)
    }
    return entry
  }

  private enqueue(entry: Entry, task: () => Promise<void>): Promise<void> {
    entry.queue = entry.queue.then(() => task().catch(() => {}))
    return entry.queue
  }

  private async runStart(
    entry: Entry,
    worktreePath: string,
    target: RecipeTarget,
    signal: AbortSignal,
  ): Promise<void> {
    const log: string[] = []
    const emit = (state: RunnerState): void => {
      if (signal.aborted) return
      entry.state = state
      this.deps.onEvent({ repo: entry.repo, number: entry.number, state })
    }
    const onLine = (line: string): void => {
      log.push(line)
      if (log.length > LOG_CAP) log.splice(0, log.length - LOG_CAP)
      emit(withLog(entry.state, log))
    }
    const fail = (message: string): void => {
      emit({ phase: 'failed', target: target.name, message, log: [...log] })
    }

    // Probing before any work makes a port conflict an instant, clean error
    // instead of a health check that "succeeds" against the wrong app.
    if (await this.deps.probePort(target.port)) {
      fail(
        `Port ${target.port} is already in use — something else is listening where ${target.name} would start.`,
      )
      return
    }
    if (signal.aborted) return

    if (target.services.length > 0) {
      emit({ phase: 'starting-services', target: target.name, log: [...log] })
      // Recorded before compose runs so a half-started stack still comes down.
      entry.servicesWorktree = worktreePath
      const up = await this.deps.commands.run(
        'docker',
        ['compose', 'up', '-d', ...target.services],
        { cwd: worktreePath, signal, onLine },
      )
      if (signal.aborted) return
      if (up.code !== 0) {
        fail(describeFailure(`Starting the ${target.services.join(', ')} services failed`, up))
        return
      }
    }

    emit({ phase: 'starting', target: target.name, log: [...log] })
    const dir = await this.deps.workspaceDir(worktreePath, target.workspace)
    if (signal.aborted) return
    if (dir === null) {
      fail(
        `The recipe's workspace "${target.workspace}" was not found in this branch's worktree.`,
      )
      return
    }

    const child = this.deps.startProcess(target.start, { cwd: dir, onLine })
    entry.process = child

    // An exit is only news while this launch still owns the process: a crash
    // after healthy or a death during startup. Teardown detaches first.
    void child.exited.then(({ code }) => {
      if (entry.process !== child) return
      entry.process = null
      if (signal.aborted) return
      const suffix = code === null ? '' : ` (exit code ${code})`
      fail(
        entry.state.phase === 'healthy'
          ? `The dev server stopped unexpectedly${suffix}.`
          : `The dev server exited before the app became healthy${suffix}.`,
      )
    })

    const waiting = new AbortController()
    const stopWaiting = (): void => waiting.abort()
    signal.addEventListener('abort', stopWaiting)
    void child.exited.then(stopWaiting)
    try {
      await this.deps.waitForHealthy(target.port, target.health, waiting.signal)
    } catch (error) {
      // Aborted means the PR closed or the process died — either already spoke.
      if (!waiting.signal.aborted && entry.process === child) {
        entry.process = null
        void child.kill()
        fail(error instanceof Error ? error.message : 'The app never became healthy')
      }
      return
    } finally {
      signal.removeEventListener('abort', stopWaiting)
    }
    if (signal.aborted || entry.process !== child) return
    emit({
      phase: 'healthy',
      target: target.name,
      url: `http://localhost:${target.port}`,
      log: [...log],
    })
  }

  /** Best-effort, unsignalled teardown: the process group first (it may hold
   * files in the worktree), then the compose services. */
  private async teardown(entry: Entry): Promise<void> {
    const child = entry.process
    entry.process = null
    if (child) await child.kill()
    if (entry.servicesWorktree) {
      await this.deps.commands.run('docker', ['compose', 'down'], {
        cwd: entry.servicesWorktree,
      })
      entry.servicesWorktree = null
    }
  }
}

function withLog(state: RunnerState, log: string[]): RunnerState {
  if (state.phase === 'idle') return state
  return { ...state, log: [...log] }
}

function keyOf(repo: string, number: number): string {
  return `${repo}#${number}`
}

function describeFailure(headline: string, result: CommandResult): string {
  if (result.code === null && /ENOENT/.test(result.output)) {
    return `${headline}: docker was not found on your PATH.`
  }
  const tail = result.output.trim().split('\n').slice(-3).join('\n').trim()
  return tail ? `${headline}: ${tail}` : headline
}
