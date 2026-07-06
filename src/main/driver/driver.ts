import type { WebContents } from 'electron'

import { locateScript, snapshotScript } from './page-scripts'

/**
 * What the Driver needs from the rest of the app, as functions because both
 * can change under a running agent session: the live view is recreated on
 * relaunch, and the app URL only exists while the runner is healthy.
 */
export interface DriverDeps {
  /** The live app's webContents; null when no live view is attached. */
  webContents(): WebContents | null
  /** The healthy app's URL; null when nothing is running. */
  appUrl(): string | null
}

export interface Screenshot {
  /** Base64 image data, ready for an image content block. */
  data: string
  mediaType: 'image/jpeg'
}

/**
 * The agent's only hands: a Chrome DevTools Protocol wrapper over the embedded
 * live view. Navigation is confined to the running app's origin, and every
 * state change is made with trusted CDP input events — the same events a real
 * user produces — so the app under review cannot tell the difference. Reads
 * (locate, snapshot) use Runtime.evaluate, which stays inside the sandboxed
 * page and grants nothing beyond what the page itself can do.
 */
export class Driver {
  constructor(private readonly deps: DriverDeps) {}

  /** Navigates to a path (or same-origin URL) inside the running app. */
  async navigate(path: string): Promise<string> {
    const contents = this.contents()
    const url = resolveWithinApp(this.origin(), path)
    await contents.loadURL(url)
    return `Now at ${contents.getURL()} — "${contents.getTitle()}"`
  }

  /** Clicks the element matching a CSS selector, as a user would. */
  async click(selector: string): Promise<string> {
    const contents = this.contents()
    const point = await this.locate(contents, selector)
    await this.clickAt(contents, point)
    return `Clicked ${selector}`
  }

  /** Focuses the matching field, clears it, and types the text. */
  async fill(selector: string, text: string): Promise<string> {
    const contents = this.contents()
    const point = await this.locate(contents, selector)
    await this.clickAt(contents, point)
    await this.selectAll(contents)
    await this.send(contents, 'Input.insertText', { text })
    return `Filled ${selector}`
  }

  /** A JPEG of the live view as the user currently sees it. */
  async screenshot(): Promise<Screenshot> {
    const contents = this.contents()
    const result = (await this.send(contents, 'Page.captureScreenshot', {
      format: 'jpeg',
      quality: 80,
    })) as { data: string }
    return { data: result.data, mediaType: 'image/jpeg' }
  }

  /** Text outline of the current page: headings plus interactive elements with selectors. */
  async snapshot(): Promise<string> {
    const contents = this.contents()
    return (await this.evaluate(contents, snapshotScript())) as string
  }

  private contents(): WebContents {
    const contents = this.deps.webContents()
    if (!contents || contents.isDestroyed()) {
      throw new Error('The app is not attached yet — the live view has to be running first')
    }
    return contents
  }

  private origin(): string {
    const url = this.deps.appUrl()
    if (!url) throw new Error('The app is not running — there is nothing to drive yet')
    return url
  }

  private async locate(
    contents: WebContents,
    selector: string,
  ): Promise<{ x: number; y: number }> {
    const result = (await this.evaluate(contents, locateScript(selector))) as
      | { error: string }
      | { x: number; y: number }
    if ('error' in result) {
      throw new Error(`Could not use "${selector}": ${result.error}`)
    }
    return result
  }

  private async clickAt(contents: WebContents, point: { x: number; y: number }): Promise<void> {
    const base = { x: point.x, y: point.y, button: 'left', clickCount: 1 }
    await this.send(contents, 'Input.dispatchMouseEvent', { ...base, type: 'mouseMoved' })
    await this.send(contents, 'Input.dispatchMouseEvent', { ...base, type: 'mousePressed' })
    await this.send(contents, 'Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' })
  }

  private async selectAll(contents: WebContents): Promise<void> {
    // cmd/ctrl+A then the inserted text replaces the selection — clears
    // controlled React inputs without synthetic value assignment.
    const modifier = process.platform === 'darwin' ? 4 : 2
    const key = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: modifier }
    await this.send(contents, 'Input.dispatchKeyEvent', { ...key, type: 'keyDown' })
    await this.send(contents, 'Input.dispatchKeyEvent', { ...key, type: 'keyUp' })
  }

  private async evaluate(contents: WebContents, expression: string): Promise<unknown> {
    const result = (await this.send(contents, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
    })) as {
      result: { value?: unknown }
      exceptionDetails?: { text: string }
    }
    if (result.exceptionDetails) {
      throw new Error(`The page rejected that action: ${result.exceptionDetails.text}`)
    }
    return result.result.value
  }

  private async send(
    contents: WebContents,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    if (!contents.debugger.isAttached()) {
      contents.debugger.attach('1.3')
    }
    return contents.debugger.sendCommand(method, params)
  }
}

/**
 * Resolves the agent's requested path against the running app and refuses
 * anything that leaves its origin — the confinement is structural, not a
 * prompt instruction.
 */
export function resolveWithinApp(appUrl: string, path: string): string {
  const origin = new URL(appUrl).origin
  let resolved: URL
  try {
    resolved = new URL(path, origin)
  } catch {
    throw new Error(`"${path}" is not a valid path or URL`)
  }
  if (resolved.origin !== origin) {
    throw new Error(
      `Navigation is confined to the app under review (${origin}); "${path}" points elsewhere`,
    )
  }
  return resolved.toString()
}
