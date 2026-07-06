import { readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

import type { RecipeLoadResult, TargetResolution } from '../../shared/types'
import type { CommandRunner } from '../workspace/command'
import { resolveAffectedTargets, type WorkspacePackage } from './resolver'

export type WorkspaceGraphResult =
  | { ok: true; packages: WorkspacePackage[] }
  | { ok: false; message: string }

// The fields turbo builds its topology from; workspace names elsewhere
// (e.g. pnpm.overrides) don't create task-graph edges.
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const

/**
 * Builds the workspace dependency graph of a checked-out worktree: pnpm
 * enumerates the workspace packages, each package.json contributes its edges
 * to other workspace packages. This is the same graph turbo derives, without
 * requiring a turbo binary in the repo. The root package is excluded — its
 * directory contains everything, and root-level changes are handled by the
 * resolver's global-path policy instead. Never rejects.
 */
export async function loadWorkspaceGraph(
  worktreePath: string,
  runner: CommandRunner,
): Promise<WorkspaceGraphResult> {
  // CommandResult.output is capped to a tail; the listing must be collected
  // line by line to survive large monorepos.
  const lines: string[] = []
  const list = await runner.run('pnpm', ['ls', '-r', '--depth', '-1', '--json'], {
    cwd: worktreePath,
    onLine: (line) => lines.push(line),
  })
  if (list.code !== 0) {
    return { ok: false, message: `pnpm could not list the workspace packages (${tail(list)})` }
  }

  let listed: unknown
  try {
    listed = JSON.parse(lines.join('\n'))
  } catch {
    return { ok: false, message: 'pnpm returned an unreadable workspace listing' }
  }
  if (!Array.isArray(listed)) {
    return { ok: false, message: 'pnpm returned an unreadable workspace listing' }
  }

  const root = resolve(worktreePath)
  const members = listed.filter(
    (entry): entry is { name: string; path: string } =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as { name?: unknown }).name === 'string' &&
      typeof (entry as { path?: unknown }).path === 'string' &&
      resolve((entry as { path: string }).path) !== root,
  )
  const names = new Set(members.map((member) => member.name))

  const packages: WorkspacePackage[] = []
  for (const member of members) {
    const manifestPath = join(member.path, 'package.json')
    let manifest: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null) throw new Error('not a mapping')
      manifest = parsed as Record<string, unknown>
    } catch {
      return { ok: false, message: `${member.name} has an unreadable package.json` }
    }
    const dependencies = new Set<string>()
    for (const field of DEPENDENCY_FIELDS) {
      const value = manifest[field]
      if (typeof value !== 'object' || value === null) continue
      for (const name of Object.keys(value)) {
        if (names.has(name) && name !== member.name) dependencies.add(name)
      }
    }
    packages.push({
      name: member.name,
      dir: relative(root, resolve(member.path)).split(sep).join('/'),
      dependencies: [...dependencies].sort(),
    })
  }
  packages.sort((a, b) => a.dir.localeCompare(b.dir))
  return { ok: true, packages }
}

/** Resolves the affected targets for a prepared worktree; never rejects. */
export async function resolveWorktreeTargets(
  worktreePath: string,
  changedPaths: string[],
  recipe: RecipeLoadResult,
  runner: CommandRunner,
): Promise<TargetResolution> {
  if (recipe.status !== 'valid') return { status: 'no-recipe' }
  const graph = await loadWorkspaceGraph(worktreePath, runner)
  if (!graph.ok) return { status: 'error', message: graph.message }
  const { affected, globalPaths } = resolveAffectedTargets(
    recipe.recipe.targets,
    changedPaths,
    graph.packages,
  )
  return { status: 'resolved', affected, globalPaths }
}

function tail(result: { output: string }): string {
  return result.output.trim().split('\n').at(-1)?.trim() || 'no output'
}
