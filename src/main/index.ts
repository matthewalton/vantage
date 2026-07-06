import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

import { GITHUB_CLIENT_ID } from './config'
import { GitHubForge } from './forge/github'
import { broadcast, registerIpc } from './ipc'
import { Session } from './session'
import { createTokenStore } from './token-store'

function createWindow(): void {
  const window = new BrowserWindow({
    title: 'Vantage',
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
    },
  })

  window.on('ready-to-show', () => {
    window.show()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  const forge = new GitHubForge({ clientId: GITHUB_CLIENT_ID })
  const session = new Session(forge, createTokenStore(), (state) =>
    broadcast('auth:state-changed', state),
  )
  registerIpc(session)
  void session.restore()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
