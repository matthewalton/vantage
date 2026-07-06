import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import type { PullRequestDetail, PullRequestFile, PullRequestSummary } from '../../../shared/types'
import { buildFileTree, type FileTree as FileTreeData } from '../lib/file-tree'
import { ipcErrorMessage } from '../lib/ipc-error'
import { relativeTime } from '../lib/relative-time'
import DiffEditor from './DiffEditor'
import FileTree from './FileTree'

type ViewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; detail: PullRequestDetail; files: PullRequestFile[]; tree: FileTreeData }

type DiffResult =
  | { status: 'error'; message: string }
  | { status: 'binary' }
  | { status: 'loaded'; original: string; modified: string; path: string }

type DiffState = DiffResult | { status: 'loading' }

interface PullRequestViewProps {
  pr: PullRequestSummary
  onBack: () => void
}

export default function PullRequestView({ pr, onBack }: PullRequestViewProps) {
  // The component mounts fresh per PR (keyed by the caller), so 'loading'
  // initial states never go stale and effects never reset state synchronously.
  const [state, setState] = useState<ViewState>({ status: 'loading' })
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [diff, setDiff] = useState<{ index: number; result: DiffResult } | null>(null)
  const [showDescription, setShowDescription] = useState(true)
  const [sideBySide, setSideBySide] = useState(true)
  const contentCache = useRef(new Map<string, Promise<string | null>>())

  useEffect(() => {
    let cancelled = false
    window.vantage.prs
      .detail(pr.repo, pr.number)
      .then(({ detail, files }) => {
        if (cancelled) return
        const tree = buildFileTree(files)
        setState({ status: 'loaded', detail, files, tree })
        setSelectedIndex(tree.order.length > 0 ? tree.order[0] : -1)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setState({
          status: 'error',
          message: ipcErrorMessage(error, 'Failed to load the pull request'),
        })
      })
    return () => {
      cancelled = true
    }
  }, [pr.repo, pr.number])

  // Load both sides of the selected file's diff, cached per path@ref so
  // revisiting a file while navigating is instant. The result is stamped with
  // the file index it belongs to; anything else renders as loading.
  useEffect(() => {
    if (state.status !== 'loaded') return
    const file = state.files[selectedIndex]
    if (!file) return
    const { detail } = state
    const fetchContent = (path: string, ref: string): Promise<string | null> => {
      const key = `${ref}:${path}`
      let promise = contentCache.current.get(key)
      if (!promise) {
        promise = window.vantage.prs.fileContent(detail.repo, path, ref)
        contentCache.current.set(key, promise)
      }
      return promise
    }

    let cancelled = false
    const originalPath = file.previousPath ?? file.path
    Promise.all([
      file.status === 'added' ? Promise.resolve('') : fetchContent(originalPath, detail.baseSha),
      file.status === 'removed' ? Promise.resolve('') : fetchContent(file.path, detail.headSha),
    ])
      .then(([original, modified]) => {
        if (cancelled) return
        const result: DiffResult =
          original === null || modified === null
            ? { status: 'binary' }
            : { status: 'loaded', original, modified, path: file.path }
        setDiff({ index: selectedIndex, result })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setDiff({
          index: selectedIndex,
          result: { status: 'error', message: ipcErrorMessage(error, 'Failed to load the diff') },
        })
      })
    return () => {
      cancelled = true
    }
  }, [state, selectedIndex])

  // j/k walk the file tree in display order from anywhere in the view,
  // including while the (read-only) diff editor has focus.
  useEffect(() => {
    const step = (delta: number): void => {
      setSelectedIndex((current) => {
        if (state.status !== 'loaded' || state.tree.order.length === 0) return current
        const { order } = state.tree
        const position = order.indexOf(current)
        const next = Math.min(Math.max(position + delta, 0), order.length - 1)
        return order[next]
      })
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isTextEntry(event.target)) return
      if (event.key === 'j') {
        event.preventDefault()
        event.stopPropagation()
        step(1)
      } else if (event.key === 'k') {
        event.preventDefault()
        event.stopPropagation()
        step(-1)
      } else if (event.key === 'Escape') {
        onBack()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [state, onBack])

  if (state.status === 'loading') {
    return <p className="screen-message">Loading pull request…</p>
  }
  if (state.status === 'error') {
    return (
      <div className="screen-message">
        <p className="error">{state.message}</p>
        <button type="button" onClick={onBack}>
          Back to pull requests
        </button>
      </div>
    )
  }

  const { detail, files, tree } = state
  const currentDiff: DiffState =
    diff && diff.index === selectedIndex ? diff.result : { status: 'loading' }
  return (
    <div className="pr-view">
      <header className="pr-view-header">
        <button type="button" onClick={onBack} title="Back to pull requests (Esc)">
          ←
        </button>
        <div className="pr-view-title">
          <h1>
            {detail.title} <span className="pr-number">#{detail.number}</span>
          </h1>
          <span className="pr-meta">
            {detail.repo} · {detail.author} · updated {relativeTime(detail.updatedAt)} ·{' '}
            {detail.headRef} → {detail.baseRef}
          </span>
        </div>
        <div className="pr-view-actions">
          <button
            type="button"
            disabled={!files[selectedIndex]}
            onClick={() => {
              const file = files[selectedIndex]
              if (file) void window.vantage.agent.start(pr.repo, pr.number, file.path)
            }}
            title="Have the agent drive the running app to where this file's change surfaces"
          >
            ▶ Show me in app
          </button>
          <button
            type="button"
            onClick={() => setShowDescription((value) => !value)}
            title={showDescription ? 'Hide description' : 'Show description'}
          >
            {showDescription ? 'Hide description' : 'Description'}
          </button>
          <button
            type="button"
            onClick={() => setSideBySide((value) => !value)}
            title="Toggle side-by-side / inline diff"
          >
            {sideBySide ? 'Inline' : 'Side by side'}
          </button>
          <button
            type="button"
            onClick={() => void window.vantage.openExternal(detail.url)}
            title="Open on GitHub"
          >
            ↗
          </button>
        </div>
      </header>

      {showDescription && (
        <div className="pr-description">
          {detail.body ? (
            <Markdown text={detail.body} />
          ) : (
            <p className="placeholder">No description.</p>
          )}
        </div>
      )}

      <div className="pr-view-body">
        <nav className="pr-files" aria-label="Changed files">
          <FileTree nodes={tree.nodes} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
        </nav>
        <div className="pr-diff">
          <DiffPane
            diff={currentDiff}
            files={files}
            selectedIndex={selectedIndex}
            detail={detail}
            sideBySide={sideBySide}
          />
        </div>
      </div>
    </div>
  )
}

interface DiffPaneProps {
  diff: DiffState
  files: PullRequestFile[]
  selectedIndex: number
  detail: PullRequestDetail
  sideBySide: boolean
}

function DiffPane({ diff, files, selectedIndex, detail, sideBySide }: DiffPaneProps) {
  const file = files[selectedIndex]
  if (files.length === 0) {
    return <p className="screen-message">This pull request changes no files.</p>
  }
  return (
    <>
      {file && (
        <div className="pr-diff-path">
          {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        </div>
      )}
      {diff.status === 'loading' && <p className="screen-message">Loading diff…</p>}
      {diff.status === 'error' && <p className="screen-message error">{diff.message}</p>}
      {diff.status === 'binary' && (
        <p className="screen-message">
          Binary or unavailable file — no text diff to show.{' '}
          <button type="button" onClick={() => void window.vantage.openExternal(detail.url)}>
            View on GitHub
          </button>
        </p>
      )}
      {diff.status === 'loaded' && (
        <DiffEditor
          original={diff.original}
          modified={diff.modified}
          path={diff.path}
          sideBySide={sideBySide}
        />
      )}
    </>
  )
}

function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        // The renderer must never navigate; markdown links open in the browser.
        a: ({ href, children }) => (
          <a
            href={href}
            onClick={(event) => {
              event.preventDefault()
              if (href) void window.vantage.openExternal(href)
            }}
          >
            {children}
          </a>
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  )
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  // Monaco's hidden textarea is fine to steal keys from: the editor is
  // read-only, so j/k would otherwise be swallowed doing nothing.
  if (target.closest('.monaco-editor')) return false
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  )
}
