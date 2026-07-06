import { useEffect, useRef, useState } from 'react'

import type { PullRequestSummary, WorkspaceState, WorkspaceStep } from '../../../shared/types'

const STEP_LABELS: Record<WorkspaceStep, string> = {
  fetching: 'Fetching the pull request…',
  'checking-out': 'Creating the worktree…',
  installing: 'Installing dependencies…',
}

/**
 * Ties the workspace lifecycle to the open PR: opening starts checkout and
 * install in the main process, unmounting tears the worktree down. Lives in
 * the PR-level component (not the App pane) so hiding the pane — e.g.
 * maximizing the diff — never destroys the worktree.
 */
export function useWorkspace(pr: PullRequestSummary): WorkspaceState {
  const [state, setState] = useState<WorkspaceState>({ phase: 'starting' })

  useEffect(() => {
    const unsubscribe = window.vantage.workspace.onState((event) => {
      if (event.repo === pr.repo && event.number === pr.number) setState(event.state)
    })
    void window.vantage.workspace.open(pr.repo, pr.number)
    return () => {
      unsubscribe()
      void window.vantage.workspace.close(pr.repo, pr.number)
    }
  }, [pr.repo, pr.number])

  return state
}

interface WorkspacePanelProps {
  pr: PullRequestSummary
  state: WorkspaceState
}

/**
 * Renders the workspace in the App pane: prompts to locate the clone and to
 * trust the repo, then shows checkout/install progress until the worktree is
 * ready for the Runner slice to launch the app in.
 */
export default function WorkspacePanel({ pr, state }: WorkspacePanelProps) {
  const [declined, setDeclined] = useState(false)
  const [locateError, setLocateError] = useState<string | null>(null)

  const reopen = (): void => {
    setDeclined(false)
    setLocateError(null)
    void window.vantage.workspace.open(pr.repo, pr.number)
  }

  const locate = async (): Promise<void> => {
    setLocateError(null)
    const result = await window.vantage.workspace.locateRepo(pr.repo)
    if (result.ok) {
      reopen()
    } else if (!result.cancelled) {
      setLocateError(result.message ?? 'That folder cannot be used.')
    }
  }

  const trust = async (): Promise<void> => {
    await window.vantage.workspace.trust(pr.repo)
    reopen()
  }

  if (declined) {
    return (
      <div className="workspace-panel centered-panel">
        <p className="placeholder">
          Workspace setup was declined, so nothing was checked out or installed.
        </p>
        <button type="button" onClick={reopen}>
          Review again
        </button>
      </div>
    )
  }

  switch (state.phase) {
    case 'starting':
      return (
        <div className="workspace-panel centered-panel">
          <p className="placeholder">Preparing workspace…</p>
        </div>
      )
    case 'needs-repo':
      return (
        <div className="workspace-panel centered-panel">
          <h3>Where is your clone of {pr.repo}?</h3>
          <p className="placeholder">
            Vantage checks the pull request out into a separate worktree, so your own checkout is
            never touched.
          </p>
          {state.message && <p className="error">{state.message}</p>}
          {locateError && <p className="error">{locateError}</p>}
          <button type="button" className="primary" onClick={() => void locate()}>
            Locate repository…
          </button>
        </div>
      )
    case 'needs-trust':
      return (
        <div className="workspace-panel centered-panel">
          <h3>Run code from {pr.repo}?</h3>
          <p className="placeholder">
            Vantage will check out pull request branches of <code>{state.repoPath}</code> and run{' '}
            <code>pnpm install</code>, which executes lifecycle scripts from the branch — the same
            trust as running <code>git checkout && pnpm install</code> yourself. Only continue for
            repositories you trust. Your choice is remembered for this repository.
          </p>
          <div className="workspace-actions">
            <button type="button" className="primary" onClick={() => void trust()}>
              Trust and continue
            </button>
            <button type="button" onClick={() => setDeclined(true)}>
              Not now
            </button>
          </div>
        </div>
      )
    case 'preparing':
      return (
        <div className="workspace-panel">
          <p className="workspace-step">{STEP_LABELS[state.step]}</p>
          <WorkspaceLog lines={state.log} />
        </div>
      )
    case 'error':
      return (
        <div className="workspace-panel">
          <p className="error workspace-step">{state.message}</p>
          {state.log.length > 0 && <WorkspaceLog lines={state.log} />}
          <div className="workspace-actions">
            <button type="button" className="primary" onClick={reopen}>
              Retry
            </button>
          </div>
        </div>
      )
    case 'ready':
      return (
        <div className="workspace-panel centered-panel">
          <h3>Worktree ready</h3>
          <p className="workspace-path">{state.worktreePath}</p>
          <p className="placeholder">
            {state.changedPaths.length} changed {state.changedPaths.length === 1 ? 'file' : 'files'}{' '}
            checked out with dependencies installed. The app will launch here in a later slice.
          </p>
        </div>
      )
  }
}

function WorkspaceLog({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null)

  useEffect(() => {
    const element = ref.current
    if (element) element.scrollTop = element.scrollHeight
  }, [lines])

  return (
    <pre ref={ref} className="workspace-log">
      {lines.join('\n')}
    </pre>
  )
}
