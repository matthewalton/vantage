import { describe, expect, it, vi } from 'vitest'

import type { WorkspaceEvent } from '../../shared/types'
import type { CommandResult, CommandRunner } from './command'
import type { RepoRecord, RepoRegistry } from './repo-registry'
import { WorkspaceManager, type WorkspaceDeps } from './workspace'

const REPO = 'octo/app'
const NUMBER = 7
const CLONE = '/Users/dev/app'
const ROOT = '/tmp/vantage-worktrees'
const DIR = `${ROOT}/octo--app-pr-7`

interface Call {
  command: string
  args: string[]
  cwd?: string
}

type Responder = (call: Call) => Partial<CommandResult> | undefined

function makeRunner(respond?: Responder): { runner: CommandRunner; calls: Call[] } {
  const calls: Call[] = []
  const runner: CommandRunner = {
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
      // ?? would turn an intentional null exit code (spawn failure) into 0.
      return { code: result?.code === undefined ? 0 : result.code, output }
    },
  }
  return { runner, calls }
}

function makeRegistry(
  initial: Record<string, RepoRecord> = {},
): RepoRegistry & { records: Record<string, RepoRecord> } {
  const registry = {
    records: initial,
    get: async (repo: string) => registry.records[repo] ?? null,
    set: async (repo: string, record: RepoRecord) => {
      registry.records[repo] = record
    },
  }
  return registry
}

function makeManager(overrides: Partial<WorkspaceDeps> = {}): {
  manager: WorkspaceManager
  events: WorkspaceEvent[]
  calls: Call[]
  removeDir: ReturnType<typeof vi.fn>
} {
  const { runner, calls } = overrides.runner
    ? { runner: overrides.runner, calls: [] }
    : makeRunner()
  const events: WorkspaceEvent[] = []
  const removeDir = vi.fn().mockResolvedValue(undefined)
  const manager = new WorkspaceManager({
    registry: makeRegistry({ [REPO]: { path: CLONE, trusted: true } }),
    runner,
    worktreeRoot: ROOT,
    loadPullRequest: vi
      .fn()
      .mockResolvedValue({ headSha: 'abc123', changedPaths: ['src/a.ts', 'src/b.ts'] }),
    loadRecipe: vi.fn().mockResolvedValue({ status: 'missing' }),
    resolveTargets: vi.fn().mockResolvedValue({ status: 'no-recipe' }),
    onEvent: (event) => events.push(event),
    removeDir,
    ...overrides,
  })
  return { manager, events, calls, removeDir }
}

function phases(events: WorkspaceEvent[]): string[] {
  return events.map((event) => event.state.phase)
}

describe('open', () => {
  it('asks for the repo location when no clone is known', async () => {
    const { manager, events } = makeManager({ registry: makeRegistry() })

    await manager.open(REPO, NUMBER)

    expect(events.at(-1)?.state).toEqual({ phase: 'needs-repo', message: null })
  })

  it('asks again with an explanation when the saved clone is gone', async () => {
    const { runner } = makeRunner((call) =>
      call.args.includes('rev-parse') ? { code: 128, output: 'not a git repository' } : undefined,
    )
    const { manager, events } = makeManager({ runner })

    await manager.open(REPO, NUMBER)

    const state = events.at(-1)?.state
    expect(state?.phase).toBe('needs-repo')
    expect(state?.phase === 'needs-repo' && state.message).toContain(CLONE)
  })

  it('stops at the trust prompt before running anything in the worktree', async () => {
    const { runner, calls } = makeRunner()
    const { manager, events } = makeManager({
      runner,
      registry: makeRegistry({ [REPO]: { path: CLONE, trusted: false } }),
    })

    await manager.open(REPO, NUMBER)

    expect(events.at(-1)?.state).toEqual({ phase: 'needs-trust', repoPath: CLONE })
    // Only the read-only clone probe ran: no fetch, no worktree, no install.
    expect(calls.map((call) => call.command)).toEqual(['git'])
    expect(calls[0].args).toContain('rev-parse')
  })

  it('fetches the PR head, adds a detached worktree, installs, and reports ready', async () => {
    const { runner, calls } = makeRunner()
    const { manager, events } = makeManager({ runner })

    await manager.open(REPO, NUMBER)

    expect(events.at(-1)?.state).toEqual({
      phase: 'ready',
      worktreePath: DIR,
      changedPaths: ['src/a.ts', 'src/b.ts'],
      recipe: { status: 'missing' },
      targets: { status: 'no-recipe' },
    })
    const relevant = calls.filter((call) => !call.args.includes('rev-parse') && !isTeardown(call))
    expect(relevant).toEqual([
      { command: 'git', args: ['-C', CLONE, 'fetch', 'origin', 'pull/7/head'], cwd: undefined },
      {
        command: 'git',
        args: ['-C', CLONE, 'worktree', 'add', '--detach', DIR, 'abc123'],
        cwd: undefined,
      },
      { command: 'pnpm', args: ['install'], cwd: DIR },
    ])
  })

  it('loads the recipe from the finished worktree and carries it in the ready state', async () => {
    const recipe = {
      status: 'valid' as const,
      recipe: {
        targets: [
          {
            name: 'web',
            workspace: 'web',
            start: 'pnpm dev',
            port: 3000,
            health: null,
            seed: null,
            credentials: null,
            services: [],
          },
        ],
      },
    }
    const loadRecipe = vi.fn().mockResolvedValue(recipe)
    const { manager, events } = makeManager({ loadRecipe })

    await manager.open(REPO, NUMBER)

    expect(loadRecipe).toHaveBeenCalledWith(DIR)
    const state = events.at(-1)?.state
    expect(state?.phase).toBe('ready')
    expect(state?.phase === 'ready' && state.recipe).toEqual(recipe)
  })

  it('resolves affected targets against the worktree and carries them in the ready state', async () => {
    const resolution = {
      status: 'resolved' as const,
      affected: [{ name: 'web', directlyChanged: true, via: [] }],
      globalPaths: [],
    }
    const resolveTargets = vi.fn().mockResolvedValue(resolution)
    const { manager, events } = makeManager({ resolveTargets })

    await manager.open(REPO, NUMBER)

    expect(resolveTargets).toHaveBeenCalledWith(DIR, ['src/a.ts', 'src/b.ts'], {
      status: 'missing',
    })
    const state = events.at(-1)?.state
    expect(state?.phase === 'ready' && state.targets).toEqual(resolution)
  })

  it('streams install output into the preparing log', async () => {
    const { runner } = makeRunner((call) =>
      call.command === 'pnpm' ? { output: 'Progress: resolved 10\nDone in 2s' } : undefined,
    )
    const { manager, events } = makeManager({ runner })

    await manager.open(REPO, NUMBER)

    const installing = events
      .map((event) => event.state)
      .filter((state) => state.phase === 'preparing' && state.step === 'installing')
    expect(installing.at(-1)).toMatchObject({ log: ['Progress: resolved 10', 'Done in 2s'] })
  })

  it('surfaces an install failure with the output tail', async () => {
    const { runner } = makeRunner((call) =>
      call.command === 'pnpm'
        ? { code: 1, output: 'ERR_PNPM_NO_LOCKFILE cannot install' }
        : undefined,
    )
    const { manager, events } = makeManager({ runner })

    await manager.open(REPO, NUMBER)

    const state = events.at(-1)?.state
    expect(state?.phase).toBe('error')
    expect(state?.phase === 'error' && state.message).toContain('pnpm install failed')
    expect(state?.phase === 'error' && state.message).toContain('ERR_PNPM_NO_LOCKFILE')
  })

  it('explains a missing pnpm binary instead of showing a raw spawn error', async () => {
    const { runner } = makeRunner((call) =>
      call.command === 'pnpm' ? { code: null, output: 'spawn pnpm ENOENT' } : undefined,
    )
    const { manager, events } = makeManager({ runner })

    await manager.open(REPO, NUMBER)

    const state = events.at(-1)?.state
    expect(state?.phase === 'error' && state.message).toContain('not found on your PATH')
  })
})

describe('close', () => {
  it('removes the worktree through git and deletes the directory', async () => {
    const { runner, calls } = makeRunner()
    const { manager, removeDir } = makeManager({ runner })
    await manager.open(REPO, NUMBER)
    calls.length = 0

    await manager.close(REPO, NUMBER)

    expect(calls).toEqual([
      {
        command: 'git',
        args: ['-C', CLONE, 'worktree', 'remove', '--force', DIR],
        cwd: undefined,
      },
      { command: 'git', args: ['-C', CLONE, 'worktree', 'prune'], cwd: undefined },
    ])
    expect(removeDir).toHaveBeenCalledWith(DIR)
  })

  it('cancels an open that has not finished, emitting no further states', async () => {
    const { manager, events } = makeManager()

    const opening = manager.open(REPO, NUMBER)
    const closing = manager.close(REPO, NUMBER)
    await Promise.all([opening, closing])

    expect(phases(events)).not.toContain('ready')
  })

  it('recreates the worktree cleanly when the PR is reopened', async () => {
    const { runner, calls } = makeRunner()
    const { manager, events } = makeManager({ runner })
    await manager.open(REPO, NUMBER)
    await manager.close(REPO, NUMBER)
    calls.length = 0

    await manager.open(REPO, NUMBER)

    expect(events.at(-1)?.state.phase).toBe('ready')
    expect(calls.some((call) => call.args.includes('add'))).toBe(true)
  })
})

describe('disposeAll', () => {
  it('tears down every open workspace', async () => {
    const { runner, calls } = makeRunner()
    const { manager } = makeManager({ runner })
    await manager.open(REPO, NUMBER)
    calls.length = 0

    await manager.disposeAll()

    expect(calls.some((call) => call.args.includes('remove'))).toBe(true)
  })
})

describe('locateRepo', () => {
  it('rejects a folder that is not a git repository', async () => {
    const { runner } = makeRunner((call) =>
      call.args.includes('rev-parse') ? { code: 128 } : undefined,
    )
    const { manager } = makeManager({ runner })

    const result = await manager.locateRepo(REPO, '/tmp/nowhere')

    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toContain('not inside a git repository')
  })

  it('rejects a clone whose remotes do not include the repo', async () => {
    const { runner } = makeRunner((call) => {
      if (call.args.includes('rev-parse')) return { output: `${CLONE}\n` }
      if (call.args.includes('remote'))
        return { output: 'origin\tgit@github.com:someone/else.git (fetch)' }
      return undefined
    })
    const { manager } = makeManager({ runner })

    const result = await manager.locateRepo(REPO, CLONE)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toContain(REPO)
  })

  it('saves the clone toplevel and keeps an existing trust decision', async () => {
    const { runner } = makeRunner((call) => {
      if (call.args.includes('rev-parse')) return { output: `${CLONE}\n` }
      if (call.args.includes('remote'))
        return { output: `origin\thttps://github.com/${REPO}.git (fetch)` }
      return undefined
    })
    const registry = makeRegistry({ [REPO]: { path: '/old/spot', trusted: true } })
    const { manager } = makeManager({ runner, registry })

    const result = await manager.locateRepo(REPO, `${CLONE}/packages/web`)

    expect(result).toEqual({ ok: true })
    expect(registry.records[REPO]).toEqual({ path: CLONE, trusted: true })
  })
})

describe('trust', () => {
  it('marks the repo trusted so the next open proceeds past the prompt', async () => {
    const registry = makeRegistry({ [REPO]: { path: CLONE, trusted: false } })
    const { manager, events } = makeManager({ registry })
    await manager.open(REPO, NUMBER)
    expect(events.at(-1)?.state.phase).toBe('needs-trust')

    await manager.trust(REPO)
    await manager.open(REPO, NUMBER)

    expect(events.at(-1)?.state.phase).toBe('ready')
  })
})

function isTeardown(call: Call): boolean {
  return call.args.includes('remove') || call.args.includes('prune')
}
