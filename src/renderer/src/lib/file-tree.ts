import type { PullRequestFile } from '../../../shared/types'

export interface TreeDir {
  kind: 'dir'
  /** Display name; single-child directory chains collapse into one segment. */
  name: string
  path: string
  children: TreeNode[]
}

export interface TreeFile {
  kind: 'file'
  name: string
  /** Index into the PR's file list; selection is tracked by this index. */
  index: number
  file: PullRequestFile
}

export type TreeNode = TreeDir | TreeFile

export interface FileTree {
  nodes: TreeNode[]
  /** File-list indices in display order, for next/previous navigation. */
  order: number[]
}

interface MutableDir {
  name: string
  path: string
  dirs: Map<string, MutableDir>
  files: TreeFile[]
}

export function buildFileTree(files: PullRequestFile[]): FileTree {
  const root: MutableDir = { name: '', path: '', dirs: new Map(), files: [] }

  files.forEach((file, index) => {
    const segments = file.path.split('/')
    const name = segments.pop()!
    let dir = root
    for (const segment of segments) {
      let child = dir.dirs.get(segment)
      if (!child) {
        child = {
          name: segment,
          path: dir.path ? `${dir.path}/${segment}` : segment,
          dirs: new Map(),
          files: [],
        }
        dir.dirs.set(segment, child)
      }
      dir = child
    }
    dir.files.push({ kind: 'file', name, index, file })
  })

  const nodes = toNodes(root)
  const order: number[] = []
  collectOrder(nodes, order)
  return { nodes, order }
}

function toNodes(dir: MutableDir): TreeNode[] {
  const dirs = [...dir.dirs.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(collapseChain)
  const files = [...dir.files].sort((a, b) => a.name.localeCompare(b.name))
  return [...dirs, ...files]
}

/** A directory whose only child is another directory renders as one segment. */
function collapseChain(dir: MutableDir): TreeDir {
  let name = dir.name
  let current = dir
  while (current.files.length === 0 && current.dirs.size === 1) {
    current = current.dirs.values().next().value!
    name = `${name}/${current.name}`
  }
  return { kind: 'dir', name, path: current.path, children: toNodes(current) }
}

function collectOrder(nodes: TreeNode[], order: number[]): void {
  for (const node of nodes) {
    if (node.kind === 'file') {
      order.push(node.index)
    } else {
      collectOrder(node.children, order)
    }
  }
}
