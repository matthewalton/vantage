import { BrowserWindow, ipcMain, shell } from 'electron'

import { GITHUB_CLIENT_ID } from './config'
import type { Session } from './session'

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, ...args)
  }
}

export function registerIpc(session: Session): void {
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
  ipcMain.handle('shell:open-external', (_event, url: unknown) => {
    if (typeof url === 'string' && url.startsWith('https://github.com/')) {
      void shell.openExternal(url)
    }
  })
}
