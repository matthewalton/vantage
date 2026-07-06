import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

import type { RecipeIssue, RecipeLoadResult, RecipeTarget } from '../../shared/types'

export const RECIPE_FILENAME = '.vantage.yml'

const TARGET_FIELDS = [
  'workspace',
  'start',
  'port',
  'health',
  'seed',
  'credentials',
  'services',
] as const

/**
 * Reads and parses the repo's recipe from a checked-out worktree. Never
 * throws: an absent file is the 'missing' state, everything else that goes
 * wrong becomes 'invalid' with issues the UI can show.
 */
export async function loadRecipe(worktreePath: string): Promise<RecipeLoadResult> {
  let text: string
  try {
    text = await readFile(join(worktreePath, RECIPE_FILENAME), 'utf8')
  } catch (error) {
    if (isFileNotFound(error)) return { status: 'missing' }
    const detail = error instanceof Error ? error.message : String(error)
    return invalid({ path: RECIPE_FILENAME, message: `could not be read: ${detail}` })
  }
  return parseRecipe(text)
}

/** Parses and validates recipe YAML; pure, so tests feed it fixture text. */
export function parseRecipe(text: string): RecipeLoadResult {
  const document = parseDocument(text)
  if (document.errors.length > 0) {
    return { status: 'invalid', issues: document.errors.map(yamlIssue) }
  }

  const root: unknown = document.toJS()
  if (!isMapping(root)) {
    return invalid({
      path: RECIPE_FILENAME,
      message: 'must be a YAML mapping with a top-level "targets" section',
    })
  }

  const issues: RecipeIssue[] = []
  for (const key of Object.keys(root)) {
    if (key !== 'targets') {
      issues.push({ path: key, message: 'unknown section — only "targets" is allowed' })
    }
  }

  if (!('targets' in root)) {
    issues.push({
      path: 'targets',
      message: 'is required — add a "targets" section with one entry per runnable app',
    })
    return { status: 'invalid', issues }
  }

  const targetsValue: unknown = root.targets
  if (!isMapping(targetsValue)) {
    issues.push({ path: 'targets', message: `must be a mapping of target name to settings` })
    return { status: 'invalid', issues }
  }
  const names = Object.keys(targetsValue)
  if (names.length === 0) {
    issues.push({ path: 'targets', message: 'must define at least one target' })
    return { status: 'invalid', issues }
  }

  const targets: RecipeTarget[] = []
  for (const name of names) {
    const target = validateTarget(name, targetsValue[name], issues)
    if (target) targets.push(target)
  }

  if (issues.length > 0) return { status: 'invalid', issues }
  return { status: 'valid', recipe: { targets } }
}

function validateTarget(name: string, value: unknown, issues: RecipeIssue[]): RecipeTarget | null {
  const at = (field?: string): string => (field ? `targets.${name}.${field}` : `targets.${name}`)
  if (!isMapping(value)) {
    issues.push({ path: at(), message: 'must be a mapping of target settings' })
    return null
  }

  const before = issues.length
  for (const key of Object.keys(value)) {
    if (!(TARGET_FIELDS as readonly string[]).includes(key)) {
      issues.push({
        path: at(key),
        message: `unknown field — expected one of ${TARGET_FIELDS.join(', ')}`,
      })
    }
  }

  const workspace = requireText(value, 'workspace', at, issues)
  const start = requireText(value, 'start', at, issues)
  const port = requirePort(value, at, issues)
  const health = optionalText(value, 'health', at, issues)
  const seed = optionalText(value, 'seed', at, issues)
  const credentials = optionalText(value, 'credentials', at, issues)
  const services = optionalServices(value, at, issues)

  if (issues.length > before) return null
  return {
    name,
    workspace: workspace as string,
    start: start as string,
    port: port as number,
    health,
    seed,
    credentials,
    services,
  }
}

type At = (field?: string) => string

function requireText(
  target: Record<string, unknown>,
  field: string,
  at: At,
  issues: RecipeIssue[],
): string | null {
  if (!(field in target)) {
    issues.push({ path: at(field), message: 'is required' })
    return null
  }
  return text(target[field], at(field), issues)
}

function optionalText(
  target: Record<string, unknown>,
  field: string,
  at: At,
  issues: RecipeIssue[],
): string | null {
  if (!(field in target) || target[field] === null) return null
  return text(target[field], at(field), issues)
}

function text(value: unknown, path: string, issues: RecipeIssue[]): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    issues.push({ path, message: `must be a non-empty string (got ${describe(value)})` })
    return null
  }
  return value
}

function requirePort(target: Record<string, unknown>, at: At, issues: RecipeIssue[]): number | null {
  if (!('port' in target)) {
    issues.push({ path: at('port'), message: 'is required' })
    return null
  }
  const value = target.port
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    const hint = typeof value === 'string' ? ' — write it without quotes' : ''
    issues.push({
      path: at('port'),
      message: `must be an integer (got ${describe(value)}${hint})`,
    })
    return null
  }
  if (value < 1 || value > 65535) {
    issues.push({ path: at('port'), message: `must be between 1 and 65535 (got ${value})` })
    return null
  }
  return value
}

function optionalServices(
  target: Record<string, unknown>,
  at: At,
  issues: RecipeIssue[],
): string[] {
  if (!('services' in target) || target.services === null) return []
  const value = target.services
  if (!Array.isArray(value)) {
    issues.push({
      path: at('services'),
      message: `must be a list of docker-compose service names (got ${describe(value)})`,
    })
    return []
  }
  const services: string[] = []
  for (const [index, entry] of value.entries()) {
    const name = text(entry, at(`services[${index}]`), issues)
    if (name !== null) services.push(name)
  }
  return services
}

function yamlIssue(error: { message: string }): RecipeIssue {
  // The parser's pretty message starts with a one-line summary ("Map keys
  // must be unique at line 5, column 3:") followed by a code frame.
  const summary = error.message.split('\n')[0].replace(/:$/, '')
  return { path: RECIPE_FILENAME, message: summary }
}

function invalid(...issues: RecipeIssue[]): RecipeLoadResult {
  return { status: 'invalid', issues }
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  if (typeof value === 'object') return 'a mapping'
  if (typeof value === 'string') return JSON.stringify(value)
  return String(value)
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}
