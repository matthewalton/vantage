import type { AffectedTarget, RecipeTarget } from '../../shared/types'

/** One package in the worktree's workspace graph. The root package is excluded. */
export interface WorkspacePackage {
  name: string
  /** Repo-relative directory, POSIX separators, no trailing slash. */
  dir: string
  /** Names of other workspace packages this one depends on. */
  dependencies: string[]
}

export interface AffectedResult {
  affected: AffectedTarget[]
  /** Changed paths outside every package that could affect any app (lockfile, root configs). */
  globalPaths: string[]
}

// Uncovered paths that cannot change a running app, so they affect no target:
// prose, licensing, git bookkeeping, CI. Files inside a workspace package are
// never filtered — they affect their package regardless of extension.
const INERT_FILE = /\.(md|mdx|markdown|txt)$/i
const INERT_BASENAMES = new Set(['license', 'codeowners', '.gitignore', '.gitattributes'])
const INERT_TOP_DIRS = new Set(['docs', 'doc', '.github'])

/**
 * Computes which recipe targets a set of changed paths affects. A change
 * inside a workspace package affects every target whose app depends on that
 * package, transitively — so a shared-package change fans out to all dependent
 * apps. Changed paths outside every package are either inert (docs, CI — affect
 * nothing) or repo-level configuration (lockfile, root tsconfig — conservatively
 * affect every target, reported as globalPaths).
 */
export function resolveAffectedTargets(
  targets: RecipeTarget[],
  changedPaths: string[],
  packages: WorkspacePackage[],
): AffectedResult {
  const changed = new Set<string>()
  const globalPaths: string[] = []
  for (const path of changedPaths) {
    const owner = owningPackage(path, packages)
    if (owner) changed.add(owner.name)
    else if (!isInert(path)) globalPaths.push(path)
  }

  const dependents = reverseEdges(packages)
  const reach = new Map<string, Set<string>>()
  for (const name of changed) reach.set(name, dependentsClosure(name, dependents))

  const affected: AffectedTarget[] = []
  for (const target of targets) {
    // Recipes may name the workspace by package name or by directory.
    const pkg = packages.find(
      (candidate) => candidate.name === target.workspace || candidate.dir === target.workspace,
    )
    let directlyChanged = false
    const via: string[] = []
    if (pkg) {
      for (const [source, reached] of reach) {
        if (!reached.has(pkg.name)) continue
        if (source === pkg.name) directlyChanged = true
        else via.push(source)
      }
    }
    if (directlyChanged || via.length > 0 || globalPaths.length > 0) {
      affected.push({ name: target.name, directlyChanged, via: via.sort() })
    }
  }
  return { affected, globalPaths }
}

/** Deepest package whose directory contains the path; null when none does. */
function owningPackage(path: string, packages: WorkspacePackage[]): WorkspacePackage | null {
  let owner: WorkspacePackage | null = null
  for (const pkg of packages) {
    if (!path.startsWith(pkg.dir + '/')) continue
    if (!owner || pkg.dir.length > owner.dir.length) owner = pkg
  }
  return owner
}

function isInert(path: string): boolean {
  if (INERT_FILE.test(path)) return true
  const segments = path.split('/')
  if (segments.length > 1 && INERT_TOP_DIRS.has(segments[0].toLowerCase())) return true
  return INERT_BASENAMES.has(segments[segments.length - 1].toLowerCase())
}

/** package name -> names of packages that directly depend on it. */
function reverseEdges(packages: WorkspacePackage[]): Map<string, string[]> {
  const dependents = new Map<string, string[]>()
  for (const pkg of packages) {
    for (const dependency of pkg.dependencies) {
      const entry = dependents.get(dependency)
      if (entry) entry.push(pkg.name)
      else dependents.set(dependency, [pkg.name])
    }
  }
  return dependents
}

/** The package itself plus everything that depends on it, transitively. */
function dependentsClosure(name: string, dependents: Map<string, string[]>): Set<string> {
  const reached = new Set([name])
  const queue = [name]
  while (queue.length > 0) {
    for (const dependent of dependents.get(queue.pop() as string) ?? []) {
      if (reached.has(dependent)) continue
      reached.add(dependent)
      queue.push(dependent)
    }
  }
  return reached
}
