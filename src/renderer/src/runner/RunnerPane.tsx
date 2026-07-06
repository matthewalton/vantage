import { useEffect, useRef, useState } from 'react'

import type {
  LiveViewBounds,
  PullRequestSummary,
  RecipeTarget,
  RunnerState,
  WorkspaceState,
} from '../../../shared/types'
import { WorkspaceLog } from '../workspace/WorkspacePanel'

/**
 * The recipe target to auto-launch: exactly one affected app, per the ticket's
 * "opening the PR automatically starts that target". Zero or several affected
 * apps fall back to the workspace summary until the target picker slice.
 */
export function soleAffectedTarget(
  state: Extract<WorkspaceState, { phase: 'ready' }>,
): RecipeTarget | null {
  if (state.recipe.status !== 'valid' || state.targets.status !== 'resolved') return null
  if (state.targets.affected.length !== 1) return null
  const name = state.targets.affected[0].name
  return state.recipe.recipe.targets.find((target) => target.name === name) ?? null
}

/**
 * Drives the live app runner from the workspace lifecycle: once the worktree
 * is ready and exactly one target is affected, the main process launches it.
 * Like useWorkspace, this lives at the Workspace level so hiding the App pane
 * never kills the dev server; only closing the PR stops it (handled in main).
 */
export function useRunner(pr: PullRequestSummary, workspace: WorkspaceState): RunnerState {
  const [state, setState] = useState<RunnerState>({ phase: 'idle' })

  useEffect(() => {
    return window.vantage.runner.onState((event) => {
      if (event.repo === pr.repo && event.number === pr.number) setState(event.state)
    })
  }, [pr.repo, pr.number])

  // Keyed on the workspace state object: each 'ready' emission is a fresh
  // checkout (reopen included), and each must trigger its own launch.
  useEffect(() => {
    if (workspace.phase !== 'ready') return
    const target = soleAffectedTarget(workspace)
    if (!target) return
    void window.vantage.runner.start(pr.repo, pr.number, target.name)
  }, [pr.repo, pr.number, workspace])

  return state
}

const PHASE_LABELS: Record<Exclude<RunnerState['phase'], 'failed' | 'healthy'>, string> = {
  idle: 'Waiting to launch…',
  'starting-services': 'Starting backing services…',
  starting: 'Starting the app…',
}

interface RunnerPaneProps {
  pr: PullRequestSummary
  target: RecipeTarget
  state: RunnerState
}

/** The live pane: launch progress, then the running app, with logs on demand. */
export default function RunnerPane({ pr, target, state }: RunnerPaneProps) {
  const [showLogs, setShowLogs] = useState(false)

  const retry = (): void => {
    void window.vantage.runner.start(pr.repo, pr.number, target.name)
  }

  if (state.phase === 'failed') {
    return (
      <div className="workspace-panel">
        <p className="error workspace-step">{state.message}</p>
        {state.log.length > 0 && <WorkspaceLog lines={state.log} />}
        <div className="workspace-actions">
          <button type="button" className="primary" onClick={retry}>
            Relaunch {target.name}
          </button>
        </div>
      </div>
    )
  }

  if (state.phase !== 'healthy') {
    return (
      <div className="workspace-panel">
        <p className="workspace-step">{PHASE_LABELS[state.phase]}</p>
        <WorkspaceLog lines={state.phase === 'idle' ? [] : state.log} />
      </div>
    )
  }

  return (
    <div className="runner-pane">
      <div className="runner-toolbar">
        <span className="recipe-target-name">{target.name}</span>
        <span className="runner-url">{state.url}</span>
        <button type="button" onClick={() => setShowLogs((value) => !value)}>
          {showLogs ? 'Hide logs' : 'Logs'}
        </button>
      </div>
      <LiveView pr={pr} />
      {showLogs && <WorkspaceLog lines={state.log} />}
    </div>
  )
}

/**
 * Where the embedded app appears. The real pixels are a main-process
 * WebContentsView layered over this element; this side measures the element
 * and reports its rectangle whenever it moves or resizes.
 */
function LiveView({ pr }: { pr: PullRequestSummary }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = (): LiveViewBounds => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    void window.vantage.liveView.attach(pr.repo, pr.number, measure())
    const report = (): void => {
      void window.vantage.liveView.setBounds(measure())
    }
    // Bounds shift without this element resizing when sibling panels change
    // (e.g. the log strip toggles), so the whole layout is observed.
    const observer = new ResizeObserver(report)
    observer.observe(element)
    observer.observe(document.body)
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      void window.vantage.liveView.detach()
    }
  }, [pr.repo, pr.number])

  return <div ref={ref} className="live-view-host" />
}
