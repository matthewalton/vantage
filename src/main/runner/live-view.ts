import { WebContentsView, shell, type BaseWindow } from 'electron'

import type { LiveViewBounds } from '../../shared/types'

/**
 * Hosts the running app inside the main window as a WebContentsView layered
 * over the renderer's App pane — a real Chromium surface the reviewer can
 * click, type, and navigate in, and the exact webContents the Driver slice
 * will attach CDP to. The renderer owns placement: it measures its host
 * element and reports bounds; this side only creates, moves, and destroys the
 * view. One view exists at a time — Vantage shows one PR at a time.
 */
export class LiveViewManager {
  private view: WebContentsView | null = null
  private window: BaseWindow | null = null

  attach(window: BaseWindow, url: string, bounds: LiveViewBounds): void {
    this.detach()
    const view = new WebContentsView({
      webPreferences: {
        // The PR branch's app is untrusted web content: no preload, no node.
        sandbox: true,
      },
    })
    // The embedded app may link out (docs, OAuth); those belong in the browser.
    view.webContents.setWindowOpenHandler(({ url: external }) => {
      if (external.startsWith('https://')) void shell.openExternal(external)
      return { action: 'deny' }
    })
    view.setBounds(rounded(bounds))
    window.contentView.addChildView(view)
    void view.webContents.loadURL(url)
    this.view = view
    this.window = window
  }

  setBounds(bounds: LiveViewBounds): void {
    this.view?.setBounds(rounded(bounds))
  }

  detach(): void {
    if (!this.view) return
    this.window?.contentView.removeChildView(this.view)
    this.view.webContents.close()
    this.view = null
    this.window = null
  }

  /** The live app's webContents, for the Driver slice to attach CDP to. */
  get webContents() {
    return this.view?.webContents ?? null
  }
}

/** setBounds requires integers; fractional CSS pixels arrive from getBoundingClientRect. */
function rounded(bounds: LiveViewBounds): Electron.Rectangle {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(0, Math.round(bounds.width)),
    height: Math.max(0, Math.round(bounds.height)),
  }
}
