import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  RecipeLoadResult,
  RepoLocateResult,
  TargetResolution,
  WorkspaceEvent,
  WorkspaceState,
  WorkspaceStep,
} from '../../shared/types'
import type { CommandResult, CommandRunner } from './command'
import type { RepoRegistry } from './repo-registry'

export interface PullRequestCheckout {
  headSha: string
  changedPaths: string[]
}

export interface WorkspaceDeps {
  registry: RepoRegistry
  runner: CommandRunner
  /** Directory holding all Vantage-managed worktrees. */
  worktreeRoot: string
  loadPullRequest(repo: string, number: number): Promise<PullRequestCheckout>
  /** Reads .vantage.yml from the prepared worktree; never rejects. */
  loadRecipe(worktreePath: string): Promise<RecipeLoadResult>
  /** Computes which recipe targets the changed paths affect; never rejects. */
  resolveTargets(
    worktreePath: string,
    changedPaths: string[],
    recipe: RecipeLoadResult,
  ): Promise<TargetResolution>
  onEvent(event: WorkspaceEvent): void
  /** Overridable for tests; defaults to a recursive fs.rm. */
  removeDir?: (path: string) => Promise<void>
}

const LOG_CAP = 200

interface Entry {
  repo: string
  number: number
  state: WorkspaceState
  abort: AbortController | null
  /** All work for one PR runs through this chain, so an open enqueued after a
   * close can never race the teardown it depends on. */
  queue: Promise<void>
}

/**
 * Owns the lifecycle of per-PR git worktrees: locating the user's clone,
 * gating the first checkout+install behind a trust confirmation, fetching the
 * PR head into a detached worktree under worktreeRoot, running pnpm install,
 * and tearing the worktree down on close. The user's own checkout is only ever
 * read from (fetch/worktree bookkeeping); its branch and files are untouched.
 */
export class WorkspaceManager {
  private readonly entries = new Map<string, Entry>()
  private readonly removeDir: (path: string) => Promise<void>

  constructor(private readonly deps: WorkspaceDeps) {
    this.removeDir = deps.removeDir ?? ((path) => rm(path, { recursive: true, force: true }))
  }

  /** Starts (or restarts) preparing the workspace; progress arrives via onEvent. */
  open(repo: string, number: number): Promise<void> {
    const entry = this.entry(repo, number)
    entry.abort?.abort()
    const abort = new AbortController()
    entry.abort = abort
    return this.enqueue(entry, () => this.runOpen(entry, abort.signal))
  }

  /** Cancels any in-flight preparation and removes the worktree. */
  close(repo: string, number: number): Promise<void> {
    const entry = this.entries.get(keyOf(repo, number))
    if (!entry) return Promise.resolve()
    entry.abort?.abort()
    entry.abort = null
    return this.enqueue(entry, async () => {
      const record = await this.deps.registry.get(entry.repo)
      await this.removeWorktree(record?.path ?? null, this.worktreeDir(entry.repo, entry.number))
      entry.state = { phase: 'starting' }
    })
  }

  /** The prepared worktree and recipe, or null until the workspace is ready.
   * The Runner starts from this so the renderer never dictates paths or
   * commands — only which recipe target to launch. */
  readyState(
    repo: string,
    number: number,
  ): { worktreePath: string; recipe: RecipeLoadResult } | null {
    const state = this.entries.get(keyOf(repo, number))?.state
    if (state?.phase !== 'ready') return null
    return { worktreePath: state.worktreePath, recipe: state.recipe }
  }

  /** Tears down every workspace; called when the app quits. */
  async disposeAll(): Promise<void> {
    await Promise.all(
      [...this.entries.values()].map((entry) => this.close(entry.repo, entry.number)),
    )
  }

  /** Validates a user-picked directory as a clone of the repo and remembers it. */
  async locateRepo(repo: string, path: string): Promise<RepoLocateResult> {
    const top = await this.deps.runner.run('git', ['-C', path, 'rev-parse', '--show-toplevel'])
    if (top.code !== 0) {
      return { ok: false, message: 'That folder is not inside a git repository.' }
    }
    const toplevel = top.output.trim().split('\n').pop()?.trim() ?? path
    const remotes = await this.deps.runner.run('git', ['-C', toplevel, 'remote', '-v'])
    const pattern = new RegExp(`[/:]${escapeRegExp(repo)}(\\.git)?(\\s|$)`, 'im')
    if (!pattern.test(remotes.output)) {
      return { ok: false, message: `That repository has no remote pointing at ${repo}.` }
    }
    const existing = await this.deps.registry.get(repo)
    await this.deps.registry.set(repo, { path: toplevel, trusted: existing?.trusted ?? false })
    return { ok: true }
  }

  /** Records the user's acceptance of the checkout-and-install trust prompt. */
  async trust(repo: string): Promise<void> {
    const record = await this.deps.registry.get(repo)
    if (record) await this.deps.registry.set(repo, { ...record, trusted: true })
  }

  private entry(repo: string, number: number): Entry {
    const key = keyOf(repo, number)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { repo, number, state: { phase: 'starting' }, abort: null, queue: Promise.resolve() }
      this.entries.set(key, entry)
    }
    return entry
  }

  private enqueue(entry: Entry, task: () => Promise<void>): Promise<void> {
    entry.queue = entry.queue.then(() => task().catch(() => {}))
    return entry.queue
  }

  private async runOpen(entry: Entry, signal: AbortSignal): Promise<void> {
    const emit = (state: WorkspaceState): void => {
      if (signal.aborted) return
      entry.state = state
      this.deps.onEvent({ repo: entry.repo, number: entry.number, state })
    }

    try {
      emit({ phase: 'starting' })
      const record = await this.deps.registry.get(entry.repo)
      if (signal.aborted) return
      if (!record) {
        emit({ phase: 'needs-repo', message: null })
        return
      }
      const probe = await this.deps.runner.run('git', [
        '-C',
        record.path,
        'rev-parse',
        '--show-toplevel',
      ])
      if (signal.aborted) return
      if (probe.code !== 0) {
        emit({
          phase: 'needs-repo',
          message: `The saved clone at ${record.path} is missing or is no longer a git repository.`,
        })
        return
      }
      if (!record.trusted) {
        emit({ phase: 'needs-trust', repoPath: record.path })
        return
      }

      const log: string[] = []
      let step: WorkspaceStep = 'fetching'
      const onLine = (line: string): void => {
        log.push(line)
        if (log.length > LOG_CAP) log.splice(0, log.length - LOG_CAP)
        emit({ phase: 'preparing', step, log: [...log] })
      }
      const setStep = (next: WorkspaceStep): void => {
        step = next
        emit({ phase: 'preparing', step, log: [...log] })
      }
      const fail = (headline: string, result: CommandResult): void => {
        emit({ phase: 'error', message: describeFailure(headline, result), log: [...log] })
      }

      setStep('fetching')
      const pr = await this.deps.loadPullRequest(entry.repo, entry.number)
      if (signal.aborted) return

      // A leftover worktree from a crash or a previous open is removed first
      // so the checkout is always fresh.
      const dir = this.worktreeDir(entry.repo, entry.number)
      await this.removeWorktree(record.path, dir)
      if (signal.aborted) return

      const fetch = await this.deps.runner.run(
        'git',
        ['-C', record.path, 'fetch', 'origin', `pull/${entry.number}/head`],
        { signal, onLine },
      )
      if (signal.aborted) return
      if (fetch.code !== 0) {
        fail(`Fetching pull request #${entry.number} from origin failed`, fetch)
        return
      }

      setStep('checking-out')
      const add = await this.deps.runner.run(
        'git',
        ['-C', record.path, 'worktree', 'add', '--detach', dir, pr.headSha],
        { signal, onLine },
      )
      if (signal.aborted) return
      if (add.code !== 0) {
        fail('Creating the worktree failed', add)
        return
      }

      setStep('installing')
      const install = await this.deps.runner.run('pnpm', ['install'], {
        cwd: dir,
        signal,
        onLine,
      })
      if (signal.aborted) return
      if (install.code !== 0) {
        fail('pnpm install failed', install)
        return
      }

      const recipe = await this.deps.loadRecipe(dir)
      if (signal.aborted) return
      const targets = await this.deps.resolveTargets(dir, pr.changedPaths, recipe)
      if (signal.aborted) return
      emit({ phase: 'ready', worktreePath: dir, changedPaths: pr.changedPaths, recipe, targets })
    } catch (error) {
      if (signal.aborted) return
      emit({
        phase: 'error',
        message: error instanceof Error ? error.message : 'Preparing the workspace failed',
        log: [],
      })
    }
  }

  /** Best-effort removal; runs without a signal so teardown always completes. */
  private async removeWorktree(clonePath: string | null, dir: string): Promise<void> {
    if (clonePath) {
      await this.deps.runner.run('git', ['-C', clonePath, 'worktree', 'remove', '--force', dir])
      await this.deps.runner.run('git', ['-C', clonePath, 'worktree', 'prune'])
    }
    // Backstop for half-created or unregistered directories.
    await this.removeDir(dir)
  }

  private worktreeDir(repo: string, number: number): string {
    return join(this.deps.worktreeRoot, `${repo.replace(/[^\w.-]/g, '--')}-pr-${number}`)
  }
}

function keyOf(repo: string, number: number): string {
  return `${repo}#${number}`
}

function describeFailure(headline: string, result: CommandResult): string {
  if (result.code === null && /ENOENT/.test(result.output)) {
    return `${headline}: the command was not found on your PATH.`
  }
  const tail = result.output.trim().split('\n').slice(-3).join('\n').trim()
  return tail ? `${headline}: ${tail}` : headline
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
