import { useReducer } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'

import { initialLayout, layoutReducer, type MainPane } from './lib/layout'

interface MainPaneProps {
  pane: MainPane
  title: string
  placeholder: string
  maximized: boolean
  onToggleMaximize: (pane: MainPane) => void
}

function MainPaneContent({ pane, title, placeholder, maximized, onToggleMaximize }: MainPaneProps) {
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
      <div className="pane-body">
        <p className="placeholder">{placeholder}</p>
      </div>
    </section>
  )
}

export default function Workspace() {
  const [layout, dispatch] = useReducer(layoutReducer, initialLayout)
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
              placeholder="PR diff will render here"
              maximized={layout.maximized === 'diff'}
              onToggleMaximize={toggleMaximize}
            />
          </Panel>
        )}
        {showDiff && showApp && <Separator className="resize-handle" />}
        {showApp && (
          <Panel id="app" defaultSize="40%" minSize="20%">
            <MainPaneContent
              pane="app"
              title="App"
              placeholder="The running application will render here"
              maximized={layout.maximized === 'app'}
              onToggleMaximize={toggleMaximize}
            />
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
                  <p className="placeholder">The AI agent will live here</p>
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
