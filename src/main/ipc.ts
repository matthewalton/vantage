import { BrowserWindow, dialog, ipcMain, shell } from 'electron'

import type { ClaudeAuthState, LiveViewBounds, RepoLocateResult } from '../shared/types'
import type { ClaudeCredentialStore } from './agent/credential-store'
import type { AgentSessions } from './agent/session'
import { GITHUB_CLIENT_ID } from './config'
import type { LiveViewManager } from './runner/live-view'
import type { Runner } from './runner/runner'
import type { Session } from './session'
import type { WorkspaceManager } from './workspace/workspace'

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, ...args)
  }
}

function prRef(repo: unknown, number: unknown): { repo: string; number: number } {
  if (typeof repo !== 'string' || typeof number !== 'number') {
    throw new Error('Invalid pull request reference')
  }
  return { repo, number }
}

function liveViewBounds(value: unknown): LiveViewBounds {
  const bounds = value as Partial<LiveViewBounds> | null
  if (
    typeof bounds?.x !== 'number' ||
    typeof bounds.y !== 'number' ||
    typeof bounds.width !== 'number' ||
    typeof bounds.height !== 'number'
  ) {
    throw new Error('Invalid live view bounds')
  }
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
}

export function registerIpc(
  session: Session,
  workspaces: WorkspaceManager,
  runners: Runner,
  liveViews: LiveViewManager,
  claudeCredentials: ClaudeCredentialStore,
  agents: AgentSessions,
): void {
  ipcMain.handle('auth:get-state', async () => {
    await session.restore()
    return session.state
  })
  ipcMain.handle('auth:sign-in', () => {
    if (!GITHUB_CLIENT_ID) {
      throw new Error(
        'No GitHub client ID configured. Set VANTAGE_GITHUB_CLIENT_ID or fill it in src/main/config.ts (see README).',
      )
    }
    return session.beginSignIn((message) => broadcast('auth:sign-in-error', message))
  })
  ipcMain.handle('auth:sign-out', () => session.signOut())
  ipcMain.handle('prs:list', () => session.listOpenPullRequests())
  ipcMain.handle('prs:detail', async (_event, repo: unknown, number: unknown) => {
    if (typeof repo !== 'string' || typeof number !== 'number') {
      throw new Error('Invalid pull request reference')
    }
    const [detail, files] = await Promise.all([
      session.getPullRequest(repo, number),
      session.listPullRequestFiles(repo, number),
    ])
    return { detail, files }
  })
  ipcMain.handle('prs:file-content', (_event, repo: unknown, path: unknown, ref: unknown) => {
    if (typeof repo !== 'string' || typeof path !== 'string' || typeof ref !== 'string') {
      throw new Error('Invalid file reference')
    }
    return session.getFileContent(repo, path, ref)
  })
  ipcMain.handle('workspace:open', (_event, repo: unknown, number: unknown) => {
    const ref = prRef(repo, number)
    // A relaunch may still hold processes inside the worktree that open is
    // about to recreate, so the runner always stops first. Fire and forget:
    // progress streams back over workspace:state events.
    void runners.stop(ref.repo, ref.number).then(() => workspaces.open(ref.repo, ref.number))
  })
  ipcMain.handle('workspace:close', (_event, repo: unknown, number: unknown) => {
    const ref = prRef(repo, number)
    // The agent must not keep driving (or seeding) a workspace being torn down.
    void agents.stop()
    liveViews.detach()
    void runners.stop(ref.repo, ref.number).then(() => workspaces.close(ref.repo, ref.number))
  })
  ipcMain.handle('runner:start', (_event, repo: unknown, number: unknown, target: unknown) => {
    const ref = prRef(repo, number)
    if (typeof target !== 'string') throw new Error('Invalid target name')
    const ready = workspaces.readyState(ref.repo, ref.number)
    if (!ready || ready.recipe.status !== 'valid') {
      throw new Error('The workspace is not ready to launch an app')
    }
    const recipeTarget = ready.recipe.recipe.targets.find((entry) => entry.name === target)
    if (!recipeTarget) {
      throw new Error(`The recipe has no target named "${target}"`)
    }
    // Fire and forget: progress streams back over runner:state events.
    void runners.start(ref.repo, ref.number, ready.worktreePath, recipeTarget)
  })
  ipcMain.handle('live-view:attach', (event, repo: unknown, number: unknown, bounds: unknown) => {
    const ref = prRef(repo, number)
    // The URL comes from the runner's own healthy state, never the renderer.
    const url = runners.currentUrl(ref.repo, ref.number)
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!url || !window) return
    liveViews.attach(window, url, liveViewBounds(bounds))
  })
  ipcMain.handle('live-view:set-bounds', (_event, bounds: unknown) => {
    liveViews.setBounds(liveViewBounds(bounds))
  })
  ipcMain.handle('live-view:detach', () => {
    liveViews.detach()
  })
  ipcMain.handle('workspace:trust', (_event, repo: unknown) => {
    if (typeof repo !== 'string') throw new Error('Invalid repo')
    return workspaces.trust(repo)
  })
  ipcMain.handle('workspace:locate', async (event, repo: unknown): Promise<RepoLocateResult> => {
    if (typeof repo !== 'string') throw new Error('Invalid repo')
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: `Locate your clone of ${repo}`,
      properties: ['openDirectory' as const],
    }
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    const path = picked.filePaths[0]
    if (picked.canceled || !path) return { ok: false, cancelled: true }
    return workspaces.locateRepo(repo, path)
  })
  ipcMain.handle('claude-auth:get', async (): Promise<ClaudeAuthState> => {
    const credential = await claudeCredentials.load()
    return credential ? { status: 'connected', kind: credential.kind } : { status: 'disconnected' }
  })
  ipcMain.handle(
    'claude-auth:connect',
    async (_event, kind: unknown, value: unknown): Promise<ClaudeAuthState> => {
      if (kind !== 'api-key' && kind !== 'subscription-token') {
        throw new Error('Invalid credential kind')
      }
      const trimmed = typeof value === 'string' ? value.trim() : ''
      if (!trimmed) throw new Error('Paste a credential first')
      await claudeCredentials.save({ kind, value: trimmed })
      return { status: 'connected', kind }
    },
  )
  ipcMain.handle('claude-auth:disconnect', async (): Promise<ClaudeAuthState> => {
    await claudeCredentials.clear()
    return { status: 'disconnected' }
  })
  ipcMain.handle('agent:get-state', () => agents.state())
  ipcMain.handle('agent:start', (_event, repo: unknown, number: unknown, filePath: unknown) => {
    const ref = prRef(repo, number)
    if (typeof filePath !== 'string' || !filePath) throw new Error('Invalid file path')
    // Fire and forget: progress and failures stream back over agent:state.
    void agents.start(ref.repo, ref.number, filePath)
  })
  ipcMain.handle('agent:stop', () => agents.stop())
  ipcMain.handle('shell:open-external', (_event, url: unknown) => {
    // PR descriptions link anywhere; https only keeps file:/app protocols out.
    if (typeof url === 'string' && url.startsWith('https://')) {
      void shell.openExternal(url)
    }
  })
}
