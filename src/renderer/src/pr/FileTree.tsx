import { useEffect, useRef } from 'react'

import type { FileStatus } from '../../../shared/types'
import type { TreeNode } from '../lib/file-tree'

const STATUS_LETTER: Record<FileStatus, string> = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  renamed: 'R',
}

interface FileTreeProps {
  nodes: TreeNode[]
  selectedIndex: number
  onSelect: (index: number) => void
}

export default function FileTree({ nodes, selectedIndex, onSelect }: FileTreeProps) {
  return (
    <ul className="file-tree" role="tree">
      <TreeLevel nodes={nodes} selectedIndex={selectedIndex} onSelect={onSelect} />
    </ul>
  )
}

function TreeLevel({ nodes, selectedIndex, onSelect }: FileTreeProps) {
  return (
    <>
      {nodes.map((node) =>
        node.kind === 'dir' ? (
          <li key={`dir:${node.path}`} role="treeitem" aria-expanded="true">
            <span className="tree-dir">{node.name}</span>
            <ul role="group">
              <TreeLevel nodes={node.children} selectedIndex={selectedIndex} onSelect={onSelect} />
            </ul>
          </li>
        ) : (
          <li key={`file:${node.file.path}`} role="treeitem">
            <FileRow node={node} selected={node.index === selectedIndex} onSelect={onSelect} />
          </li>
        ),
      )}
    </>
  )
}

interface FileRowProps {
  node: Extract<TreeNode, { kind: 'file' }>
  selected: boolean
  onSelect: (index: number) => void
}

function FileRow({ node, selected, onSelect }: FileRowProps) {
  const ref = useRef<HTMLButtonElement>(null)

  // Keyboard navigation changes the selection from outside the tree; keep the
  // selected row visible so the reviewer never loses their place.
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const { file } = node
  return (
    <button
      ref={ref}
      type="button"
      className={`tree-file${selected ? ' selected' : ''}`}
      aria-current={selected || undefined}
      onClick={() => onSelect(node.index)}
      title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
    >
      <span className={`file-status status-${file.status}`}>{STATUS_LETTER[file.status]}</span>
      <span className="file-name">{node.name}</span>
      <span className="file-counts">
        {file.additions > 0 && <span className="added">+{file.additions}</span>}
        {file.deletions > 0 && <span className="removed">−{file.deletions}</span>}
      </span>
    </button>
  )
}
