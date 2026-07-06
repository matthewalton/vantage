import { BrowserWindow, dialog, ipcMain, shell } from 'electron'

import type { RepoLocateResult } from '../shared/types'
import { GITHUB_CLIENT_ID } from './config'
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

export function registerIpc(session: Session, workspaces: WorkspaceManager): void {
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
    // Fire and forget: progress streams back over workspace:state events.
    void workspaces.open(ref.repo, ref.number)
  })
  ipcMain.handle('workspace:close', (_event, repo: unknown, number: unknown) => {
    const ref = prRef(repo, number)
    void workspaces.close(ref.repo, ref.number)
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
  ipcMain.handle('shell:open-external', (_event, url: unknown) => {
    // PR descriptions link anywhere; https only keeps file:/app protocols out.
    if (typeof url === 'string' && url.startsWith('https://')) {
      void shell.openExternal(url)
    }
  })
}
