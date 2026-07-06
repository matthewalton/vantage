import { describe, expect, it } from 'vitest'

import { initialLayout, layoutReducer, type LayoutAction, type LayoutState } from './layout'

describe('layoutReducer', () => {
  const cases: Array<{
    name: string
    state: LayoutState
    action: LayoutAction
    expected: LayoutState
  }> = [
    {
      name: 'maximizing the diff pane from the default layout',
      state: { maximized: null, sidebarCollapsed: false },
      action: { type: 'toggle-maximize', pane: 'diff' },
      expected: { maximized: 'diff', sidebarCollapsed: false },
    },
    {
      name: 'maximizing the app pane from the default layout',
      state: { maximized: null, sidebarCollapsed: false },
      action: { type: 'toggle-maximize', pane: 'app' },
      expected: { maximized: 'app', sidebarCollapsed: false },
    },
    {
      name: 'toggling maximize on the already-maximized pane restores the split',
      state: { maximized: 'diff', sidebarCollapsed: false },
      action: { type: 'toggle-maximize', pane: 'diff' },
      expected: { maximized: null, sidebarCollapsed: false },
    },
    {
      name: 'maximizing the other pane switches which pane is maximized',
      state: { maximized: 'diff', sidebarCollapsed: false },
      action: { type: 'toggle-maximize', pane: 'app' },
      expected: { maximized: 'app', sidebarCollapsed: false },
    },
    {
      name: 'maximizing leaves the sidebar state alone',
      state: { maximized: null, sidebarCollapsed: true },
      action: { type: 'toggle-maximize', pane: 'app' },
      expected: { maximized: 'app', sidebarCollapsed: true },
    },
    {
      name: 'collapsing the sidebar',
      state: { maximized: null, sidebarCollapsed: false },
      action: { type: 'toggle-sidebar' },
      expected: { maximized: null, sidebarCollapsed: true },
    },
    {
      name: 'reopening the sidebar leaves a maximized pane maximized',
      state: { maximized: 'app', sidebarCollapsed: true },
      action: { type: 'toggle-sidebar' },
      expected: { maximized: 'app', sidebarCollapsed: false },
    },
  ]

  it.each(cases)('$name', ({ state, action, expected }) => {
    expect(layoutReducer(state, action)).toEqual(expected)
  })

  it('starts with both panes visible and the sidebar open', () => {
    expect(initialLayout).toEqual({ maximized: null, sidebarCollapsed: false })
  })
})
