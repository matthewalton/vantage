import { describe, expect, it } from 'vitest'

import type { AffectedTarget, RecipeTarget } from '../../shared/types'
import { resolveAffectedTargets, type WorkspacePackage } from './resolver'

// apps/web -> packages/ui -> packages/config, apps/web -> packages/config,
// apps/admin -> packages/ui, apps/api -> packages/config. Nothing depends on
// packages/tooling.
const MONOREPO: WorkspacePackage[] = [
  { name: '@acme/web', dir: 'apps/web', dependencies: ['@acme/ui', '@acme/config'] },
  { name: '@acme/admin', dir: 'apps/admin', dependencies: ['@acme/ui'] },
  { name: '@acme/api', dir: 'apps/api', dependencies: ['@acme/config'] },
  { name: '@acme/ui', dir: 'packages/ui', dependencies: ['@acme/config'] },
  { name: '@acme/config', dir: 'packages/config', dependencies: [] },
  { name: '@acme/tooling', dir: 'packages/tooling', dependencies: [] },
]

const TARGETS: RecipeTarget[] = [
  target('web', '@acme/web'),
  target('admin', '@acme/admin'),
  target('api', '@acme/api'),
]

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

interface Case {
  title: string
  changedPaths: string[]
  targets?: RecipeTarget[]
  packages?: WorkspacePackage[]
  affected: AffectedTarget[]
  globalPaths?: string[]
}

const CASES: Case[] = [
  {
    title: 'a change inside one app affects only that app',
    changedPaths: ['apps/web/src/page.tsx'],
    affected: [direct('web')],
  },
  {
    title: 'a shared-package change fans out to every dependent app',
    changedPaths: ['packages/ui/src/button.tsx'],
    affected: [via('web', '@acme/ui'), via('admin', '@acme/ui')],
  },
  {
    title: 'fan-out follows transitive dependents, not just direct ones',
    changedPaths: ['packages/config/index.ts'],
    affected: [via('web', '@acme/config'), via('admin', '@acme/config'), via('api', '@acme/config')],
  },
  {
    title: 'a change to a package nothing depends on affects no target',
    changedPaths: ['packages/tooling/lint.ts'],
    affected: [],
  },
  {
    title: 'a docs-only change affects nothing and is not treated as global',
    changedPaths: ['README.md', 'docs/setup/guide.png', 'LICENSE', '.github/workflows/ci.yml'],
    affected: [],
  },
  {
    title: 'an uncovered root config conservatively affects every target',
    changedPaths: ['pnpm-lock.yaml'],
    affected: [global('web'), global('admin'), global('api')],
    globalPaths: ['pnpm-lock.yaml'],
  },
  {
    title: 'global paths and package changes combine per target',
    changedPaths: ['tsconfig.base.json', 'apps/api/src/router.ts'],
    affected: [global('web'), global('admin'), direct('api')],
    globalPaths: ['tsconfig.base.json'],
  },
  {
    title: 'docs inside a package still count as a change to that package',
    changedPaths: ['apps/admin/README.md'],
    affected: [direct('admin')],
  },
  {
    title: 'a directory-name prefix is not containment: apps/webby is not apps/web',
    changedPaths: ['apps/webby/index.ts'],
    affected: [global('web'), global('admin'), global('api')],
    globalPaths: ['apps/webby/index.ts'],
  },
  {
    title: 'the deepest package owns a path when package directories nest',
    changedPaths: ['packages/ui/icons/src/arrow.tsx'],
    packages: [
      ...MONOREPO,
      { name: '@acme/icons', dir: 'packages/ui/icons', dependencies: [] },
    ],
    affected: [],
  },
  {
    title: 'a target may name its workspace by directory instead of package name',
    changedPaths: ['apps/web/src/page.tsx'],
    targets: [target('web', 'apps/web')],
    affected: [direct('web')],
  },
  {
    title: 'a directly-changed app also reached through a dependency reports both',
    changedPaths: ['apps/web/src/page.tsx', 'packages/ui/src/button.tsx'],
    affected: [
      { name: 'web', directlyChanged: true, via: ['@acme/ui'] },
      via('admin', '@acme/ui'),
    ],
  },
  {
    title: 'a target whose workspace is not in the graph is only reached by global changes',
    changedPaths: ['packages/ui/src/button.tsx'],
    targets: [target('ghost', '@acme/ghost'), target('web', '@acme/web')],
    affected: [via('web', '@acme/ui')],
  },
  {
    title: 'no changed paths affect nothing',
    changedPaths: [],
    affected: [],
  },
]

function direct(name: string): AffectedTarget {
  return { name, directlyChanged: true, via: [] }
}

function via(name: string, ...packages: string[]): AffectedTarget {
  return { name, directlyChanged: false, via: packages }
}

/** Affected only because repo-level files changed. */
function global(name: string): AffectedTarget {
  return { name, directlyChanged: false, via: [] }
}

describe('resolveAffectedTargets', () => {
  it.each(CASES)('$title', ({ changedPaths, targets, packages, affected, globalPaths }) => {
    const result = resolveAffectedTargets(
      targets ?? TARGETS,
      changedPaths,
      packages ?? MONOREPO,
    )
    expect(result.affected).toEqual(affected)
    expect(result.globalPaths).toEqual(globalPaths ?? [])
  })
})
