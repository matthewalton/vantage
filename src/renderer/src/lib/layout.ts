export type MainPane = 'diff' | 'app'

export interface LayoutState {
  /** Which main pane fills the whole main area, or null when both are visible. */
  maximized: MainPane | null
  sidebarCollapsed: boolean
}

export type LayoutAction = { type: 'toggle-maximize'; pane: MainPane } | { type: 'toggle-sidebar' }

export const initialLayout: LayoutState = {
  maximized: null,
  sidebarCollapsed: false,
}

export function layoutReducer(state: LayoutState, action: LayoutAction): LayoutState {
  switch (action.type) {
    case 'toggle-maximize':
      return {
        ...state,
        maximized: state.maximized === action.pane ? null : action.pane,
      }
    case 'toggle-sidebar':
      return { ...state, sidebarCollapsed: !state.sidebarCollapsed }
  }
}
