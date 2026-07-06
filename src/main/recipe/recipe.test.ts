import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import type { Recipe } from '../../shared/types'
import { loadRecipe, parseRecipe, RECIPE_FILENAME } from './recipe'

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
}

describe('parseRecipe accepts valid recipes', () => {
  const cases: Array<{ fixture: string; recipe: Recipe }> = [
    {
      fixture: 'valid-full.yml',
      recipe: {
        targets: [
          {
            name: 'web',
            workspace: '@acme/web',
            start: 'pnpm dev',
            port: 3000,
            health: '/api/health',
            seed: 'pnpm run seed',
            credentials: 'reviewer',
            services: ['postgres', 'redis'],
          },
          {
            name: 'admin',
            workspace: '@acme/admin',
            start: 'pnpm dev --filter admin',
            port: 3100,
            health: '/healthz',
            seed: null,
            credentials: null,
            services: ['postgres'],
          },
        ],
      },
    },
    {
      fixture: 'valid-minimal.yml',
      recipe: {
        targets: [
          {
            name: 'web',
            workspace: 'web',
            start: 'pnpm dev',
            port: 5173,
            health: null,
            seed: null,
            credentials: null,
            services: [],
          },
        ],
      },
    },
  ]

  it.each(cases)('$fixture', ({ fixture: name, recipe }) => {
    expect(parseRecipe(fixture(name))).toEqual({ status: 'valid', recipe })
  })
})

describe('parseRecipe rejects invalid recipes with field-level issues', () => {
  // Each expected issue is [path, ...message fragments the user needs to see].
  const cases: Array<{ fixture: string; issues: string[][] }> = [
    {
      fixture: 'invalid-syntax.yml',
      issues: [[RECIPE_FILENAME, 'line']],
    },
    {
      fixture: 'invalid-duplicate-target.yml',
      issues: [[RECIPE_FILENAME, 'unique', 'line 6']],
    },
    {
      fixture: 'invalid-missing-fields.yml',
      issues: [
        ['targets.web.workspace', 'required'],
        ['targets.web.port', 'required'],
        ['targets.api.start', 'required'],
      ],
    },
    {
      fixture: 'invalid-wrong-types.yml',
      issues: [
        ['targets.web.start', 'non-empty string', '3000'],
        ['targets.web.port', 'integer', '"3000"', 'without quotes'],
        ['targets.web.health', 'non-empty string'],
        ['targets.web.services', 'list', '"postgres"'],
      ],
    },
    {
      fixture: 'invalid-no-targets.yml',
      issues: [
        ['name', 'unknown section'],
        ['targets', 'required'],
      ],
    },
    {
      fixture: 'invalid-empty-targets.yml',
      issues: [['targets', 'at least one target']],
    },
    {
      fixture: 'invalid-unknown-fields.yml',
      issues: [
        ['version', 'unknown section'],
        ['targets.web.prot', 'unknown field', 'port'],
        ['targets.web.port', 'required'],
      ],
    },
    {
      fixture: 'invalid-not-mapping.yml',
      issues: [[RECIPE_FILENAME, 'mapping', 'targets']],
    },
  ]

  it.each(cases)('$fixture', ({ fixture: name, issues }) => {
    const result = parseRecipe(fixture(name))
    expect(result.status).toBe('invalid')
    if (result.status !== 'invalid') return
    expect(result.issues.map((issue) => issue.path).sort()).toEqual(
      issues.map(([path]) => path).sort(),
    )
    for (const [path, ...fragments] of issues) {
      const issue = result.issues.find((candidate) => candidate.path === path)
      for (const fragment of fragments) {
        expect(issue?.message.toLowerCase()).toContain(fragment.toLowerCase())
      }
    }
  })

  it('reports out-of-range ports', () => {
    const result = parseRecipe(
      'targets:\n  web:\n    workspace: web\n    start: pnpm dev\n    port: 123456\n',
    )
    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' && result.issues).toEqual([
      { path: 'targets.web.port', message: 'must be between 1 and 65535 (got 123456)' },
    ])
  })
})

describe('loadRecipe', () => {
  const dirs: string[] = []

  async function makeWorktree(recipeText?: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'vantage-recipe-'))
    dirs.push(dir)
    if (recipeText !== undefined) await writeFile(join(dir, RECIPE_FILENAME), recipeText)
    return dir
  }

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('parses the .vantage.yml found in the worktree', async () => {
    const dir = await makeWorktree(fixture('valid-minimal.yml'))

    const result = await loadRecipe(dir)

    expect(result.status).toBe('valid')
    expect(result.status === 'valid' && result.recipe.targets[0].name).toBe('web')
  })

  it('reports a worktree without a recipe as missing, not an error', async () => {
    const dir = await makeWorktree()

    await expect(loadRecipe(dir)).resolves.toEqual({ status: 'missing' })
  })

  it('reports an unreadable recipe as invalid instead of throwing', async () => {
    const dir = await makeWorktree()
    // A directory at the recipe's path makes readFile fail with EISDIR.
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(dir, RECIPE_FILENAME))

    const result = await loadRecipe(dir)

    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' && result.issues[0].path).toBe(RECIPE_FILENAME)
    expect(result.status === 'invalid' && result.issues[0].message).toContain('could not be read')
  })
})
