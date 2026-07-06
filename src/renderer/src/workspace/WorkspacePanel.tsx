import { useEffect, useRef, useState } from 'react'

import type {
  AffectedTarget,
  PullRequestSummary,
  RecipeLoadResult,
  RunnerState,
  TargetResolution,
  WorkspaceState,
  WorkspaceStep,
} from '../../../shared/types'
import RunnerPane, { soleAffectedTarget } from '../runner/RunnerPane'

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
  runnerState: RunnerState
}

/**
 * Renders the workspace in the App pane: prompts to locate the clone and to
 * trust the repo, shows checkout/install progress, then — when exactly one
 * app is affected — hands the pane to the Runner's live view of that app.
 */
export default function WorkspacePanel({ pr, state, runnerState }: WorkspacePanelProps) {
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
    case 'ready': {
      const target = soleAffectedTarget(state)
      if (target) {
        return <RunnerPane pr={pr} target={target} state={runnerState} />
      }
      return (
        <div className="workspace-panel centered-panel">
          <h3>Worktree ready</h3>
          <p className="workspace-path">{state.worktreePath}</p>
          <p className="placeholder">
            {state.changedPaths.length} changed {state.changedPaths.length === 1 ? 'file' : 'files'}{' '}
            checked out with dependencies installed. Auto-launch needs exactly one affected app;
            picking between several arrives in a later slice.
          </p>
          <AffectedApps resolution={state.targets} />
          <RecipeSummary recipe={state.recipe} />
        </div>
      )
    }
  }
}

/**
 * Names the recipe targets this PR's changes reach, per the worktree's package
 * graph — or says plainly that no runnable app is affected. Absent entirely
 * when there is no valid recipe: RecipeSummary already explains that state.
 */
function AffectedApps({ resolution }: { resolution: TargetResolution }) {
  if (resolution.status === 'no-recipe') return null
  if (resolution.status === 'error') {
    return (
      <div className="recipe-summary">
        <h4>Affected apps</h4>
        <p className="affected-note">
          Couldn&apos;t work out which apps this change affects: {resolution.message}
        </p>
      </div>
    )
  }
  return (
    <div className="recipe-summary">
      <h4>Affected apps</h4>
      {resolution.affected.length === 0 ? (
        <p className="affected-note">No runnable app is affected by this change.</p>
      ) : (
        <ul className="recipe-targets">
          {resolution.affected.map((target) => (
            <li key={target.name}>
              <span className="recipe-target-name">{target.name}</span>
              <span className="affected-reason">{reasonFor(target)}</span>
            </li>
          ))}
        </ul>
      )}
      {resolution.globalPaths.length > 0 && (
        <p className="affected-note">
          Repo-level {resolution.globalPaths.length === 1 ? 'file' : 'files'} changed (
          {truncateList(resolution.globalPaths, 3)}), which can affect every app.
        </p>
      )}
    </div>
  )
}

function reasonFor(target: AffectedTarget): string {
  const parts: string[] = []
  if (target.directlyChanged) parts.push('changed directly')
  if (target.via.length > 0) parts.push(`via ${target.via.join(', ')}`)
  if (parts.length === 0) parts.push('repo-level change')
  return parts.join(' · ')
}

function truncateList(items: string[], limit: number): string {
  if (items.length <= limit) return items.join(', ')
  return `${items.slice(0, limit).join(', ')} and ${items.length - limit} more`
}

/** Shows what the repo's .vantage.yml recipe makes runnable — or exactly why it doesn't. */
function RecipeSummary({ recipe }: { recipe: RecipeLoadResult }) {
  switch (recipe.status) {
    case 'valid':
      return (
        <div className="recipe-summary">
          <h4>Recipe targets</h4>
          <ul className="recipe-targets">
            {recipe.recipe.targets.map((target) => (
              <li key={target.name}>
                <span className="recipe-target-name">{target.name}</span>
                <span className="recipe-target-port">port {target.port}</span>
              </li>
            ))}
          </ul>
        </div>
      )
    case 'invalid':
      return (
        <div className="recipe-summary">
          <h4>
            <code>.vantage.yml</code> has problems
          </h4>
          <ul className="recipe-issues">
            {recipe.issues.map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>
                <code>{issue.path}</code> {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'missing':
      return (
        <p className="placeholder">
          This repository has no <code>.vantage.yml</code> recipe, so Vantage doesn&apos;t know how
          to launch its apps yet. A recipe can be added by hand for now — inference will draft one
          in a later slice.
        </p>
      )
  }
}

export function WorkspaceLog({ lines }: { lines: string[] }) {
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
