import { useReducer, type ReactNode } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'

import type { PullRequestSummary } from '../../shared/types'
import AgentSidebar from './agent/AgentSidebar'
import { initialLayout, layoutReducer, type MainPane } from './lib/layout'
import PullRequestView from './pr/PullRequestView'
import { useRunner } from './runner/RunnerPane'
import WorkspacePanel, { useWorkspace } from './workspace/WorkspacePanel'

interface MainPaneProps {
  pane: MainPane
  title: string
  maximized: boolean
  onToggleMaximize: (pane: MainPane) => void
  children: ReactNode
}

function MainPaneContent({ pane, title, maximized, onToggleMaximize, children }: MainPaneProps) {
  return (
    <section className="pane" aria-label={title}>
      <header className="pane-header">
        <h2>{title}</h2>
        <button
          type="button"
          onClick={() => onToggleMaximize(pane)}
          title={maximized ? 'Restore split' : 'Maximize pane'}
        >
          {maximized ? '⤡' : '⤢'}
        </button>
      </header>
      <div className="pane-body">{children}</div>
    </section>
  )
}

interface WorkspaceProps {
  pr: PullRequestSummary
  onBack: () => void
}

export default function Workspace({ pr, onBack }: WorkspaceProps) {
  const [layout, dispatch] = useReducer(layoutReducer, initialLayout)
  const workspaceState = useWorkspace(pr)
  const runnerState = useRunner(pr, workspaceState)
  const toggleMaximize = (pane: MainPane) => dispatch({ type: 'toggle-maximize', pane })

  const showDiff = layout.maximized !== 'app'
  const showApp = layout.maximized !== 'diff'

  return (
    <div className="workspace">
      <Group orientation="horizontal" id="vantage-workspace">
        {showDiff && (
          <Panel id="diff" defaultSize="40%" minSize="20%">
            <MainPaneContent
              pane="diff"
              title="Diff"
              maximized={layout.maximized === 'diff'}
              onToggleMaximize={toggleMaximize}
            >
              <PullRequestView pr={pr} onBack={onBack} />
            </MainPaneContent>
          </Panel>
        )}
        {showDiff && showApp && <Separator className="resize-handle" />}
        {showApp && (
          <Panel id="app" defaultSize="40%" minSize="20%">
            <MainPaneContent
              pane="app"
              title="App"
              maximized={layout.maximized === 'app'}
              onToggleMaximize={toggleMaximize}
            >
              <WorkspacePanel pr={pr} state={workspaceState} runnerState={runnerState} />
            </MainPaneContent>
          </Panel>
        )}
        {!layout.sidebarCollapsed && (
          <>
            <Separator className="resize-handle" />
            <Panel id="sidebar" defaultSize="20%" minSize="12%" maxSize="40%">
              <section className="pane sidebar" aria-label="Agent">
                <header className="pane-header">
                  <h2>Agent</h2>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'toggle-sidebar' })}
                    title="Collapse sidebar"
                  >
                    ⇥
                  </button>
                </header>
                <div className="pane-body">
                  <AgentSidebar pr={pr} />
                </div>
              </section>
            </Panel>
          </>
        )}
      </Group>
      {layout.sidebarCollapsed && (
        <button
          type="button"
          className="sidebar-reveal"
          onClick={() => dispatch({ type: 'toggle-sidebar' })}
          title="Open sidebar"
        >
          ⇤
        </button>
      )}
    </div>
  )
}
