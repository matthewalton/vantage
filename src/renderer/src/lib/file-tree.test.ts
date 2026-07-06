import { describe, expect, it } from 'vitest'

import type { PullRequestFile } from '../../../shared/types'
import { buildFileTree, type TreeDir, type TreeFile } from './file-tree'

function file(path: string, status: PullRequestFile['status'] = 'modified'): PullRequestFile {
  return { path, previousPath: null, status, additions: 1, deletions: 0 }
}

describe('buildFileTree', () => {
  it('groups files under nested directories with dirs before files', () => {
    const { nodes } = buildFileTree([file('readme.md'), file('src/app.ts'), file('src/b.ts')])

    expect(nodes.map((n) => n.kind)).toEqual(['dir', 'file'])
    const src = nodes[0] as TreeDir
    expect(src.name).toBe('src')
    expect(src.children.map((c) => (c as TreeFile).name)).toEqual(['app.ts', 'b.ts'])
  })

  it('collapses single-child directory chains into one segment', () => {
    const { nodes } = buildFileTree([file('src/main/forge/github.ts')])

    const dir = nodes[0] as TreeDir
    expect(dir.name).toBe('src/main/forge')
    expect(dir.path).toBe('src/main/forge')
    expect(dir.children.map((c) => (c as TreeFile).name)).toEqual(['github.ts'])
  })

  it('keeps a directory uncollapsed when it holds files of its own', () => {
    const { nodes } = buildFileTree([file('src/index.ts'), file('src/lib/util.ts')])

    const src = nodes[0] as TreeDir
    expect(src.name).toBe('src')
    expect(src.children.map((c) => c.name)).toEqual(['lib', 'index.ts'])
  })

  it('returns display order as original file-list indices for keyboard nav', () => {
    const files = [file('zebra.ts'), file('a/one.ts'), file('alpha.ts')]

    const { order } = buildFileTree(files)

    // Display order: a/one.ts, alpha.ts, zebra.ts
    expect(order).toEqual([1, 2, 0])
  })
})
