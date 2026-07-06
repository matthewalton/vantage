import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { RecipeLoadResult, RecipeTarget } from '../../shared/types'
import type { CommandRunner } from '../workspace/command'
import { loadWorkspaceGraph, resolveWorktreeTargets } from './graph'

const WORKTREE = join(__dirname, 'fixtures', 'monorepo')

const LISTING = JSON.stringify(
  [
    { name: 'acme', path: WORKTREE, private: true },
    { name: '@acme/web', path: join(WORKTREE, 'apps/web') },
    { name: '@acme/admin', path: join(WORKTREE, 'apps/admin') },
    { name: '@acme/ui', path: join(WORKTREE, 'packages/ui') },
  ],
  null,
  2,
)

function makeRunner(result: { code: number | null; output: string }): CommandRunner {
  return {
    run: async (_command, _args, options = {}) => {
      for (const line of result.output.split('\n')) {
        if (line.trim()) options.onLine?.(line)
      }
      // Real runs cap output to a tail; the loader must not depend on it.
      return { code: result.code, output: result.output.slice(-100) }
    },
  }
}

describe('loadWorkspaceGraph', () => {
  it('builds the package graph from the pnpm listing and package.json files', async () => {
    const graph = await loadWorkspaceGraph(WORKTREE, makeRunner({ code: 0, output: LISTING }))

    // Root package excluded; only workspace-internal deps survive, across
    // dependency kinds (prod for web, dev for admin); external react and
    // typescript are dropped.
    expect(graph).toEqual({
      ok: true,
      packages: [
        { name: '@acme/admin', dir: 'apps/admin', dependencies: ['@acme/ui'] },
        { name: '@acme/web', dir: 'apps/web', dependencies: ['@acme/ui'] },
        { name: '@acme/ui', dir: 'packages/ui', dependencies: [] },
      ],
    })
  })

  it('reports a failed pnpm run with its output tail', async () => {
    const graph = await loadWorkspaceGraph(
      WORKTREE,
      makeRunner({ code: 1, output: 'ERR_PNPM_INVALID_WORKSPACE bad glob' }),
    )

    expect(graph).toEqual({
      ok: false,
      message: expect.stringContaining('ERR_PNPM_INVALID_WORKSPACE') as string,
    })
  })

  it('reports unparseable listing output instead of throwing', async () => {
    const graph = await loadWorkspaceGraph(WORKTREE, makeRunner({ code: 0, output: 'not json' }))

    expect(graph).toEqual({
      ok: false,
      message: expect.stringContaining('unreadable') as string,
    })
  })
})

describe('resolveWorktreeTargets', () => {
  const recipe: RecipeLoadResult = {
    status: 'valid',
    recipe: {
      targets: [target('web', '@acme/web'), target('admin', '@acme/admin')],
    },
  }

  it('resolves affected targets end to end over the fixture worktree', async () => {
    const resolution = await resolveWorktreeTargets(
      WORKTREE,
      ['packages/ui/src/button.tsx'],
      recipe,
      makeRunner({ code: 0, output: LISTING }),
    )

    expect(resolution).toEqual({
      status: 'resolved',
      affected: [
        { name: 'web', directlyChanged: false, via: ['@acme/ui'] },
        { name: 'admin', directlyChanged: false, via: ['@acme/ui'] },
      ],
      globalPaths: [],
    })
  })

  it('skips resolution when there is no valid recipe', async () => {
    const resolution = await resolveWorktreeTargets(
      WORKTREE,
      ['packages/ui/src/button.tsx'],
      { status: 'missing' },
      makeRunner({ code: 0, output: LISTING }),
    )

    expect(resolution).toEqual({ status: 'no-recipe' })
  })

  it('surfaces a graph failure as an error resolution', async () => {
    const resolution = await resolveWorktreeTargets(
      WORKTREE,
      ['packages/ui/src/button.tsx'],
      recipe,
      makeRunner({ code: null, output: 'spawn pnpm ENOENT' }),
    )

    expect(resolution).toEqual({
      status: 'error',
      message: expect.stringContaining('pnpm') as string,
    })
  })
})

function target(name: string, workspace: string): RecipeTarget {
  return {
    name,
    workspace,
    start: 'pnpm dev',
    port: 3000,
    health: null,
    seed: null,
    credentials: null,
    services: [],
  }
}
