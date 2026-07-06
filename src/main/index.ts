import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

import { GITHUB_CLIENT_ID } from './config'
import { GitHubForge } from './forge/github'
import { broadcast, registerIpc } from './ipc'
import { loadRecipe } from './recipe/recipe'
import { Session } from './session'
import { resolveWorktreeTargets } from './targets/graph'
import { createTokenStore } from './token-store'
import { createCommandRunner } from './workspace/command'
import { createRepoRegistry } from './workspace/repo-registry'
import { WorkspaceManager } from './workspace/workspace'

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
  const runner = createCommandRunner()
  const workspaces = new WorkspaceManager({
    registry: createRepoRegistry(join(app.getPath('userData'), 'repos.json')),
    runner,
    worktreeRoot: join(app.getPath('userData'), 'worktrees'),
    loadPullRequest: async (repo, number) => {
      const [detail, files] = await Promise.all([
        session.getPullRequest(repo, number),
        session.listPullRequestFiles(repo, number),
      ])
      return { headSha: detail.headSha, changedPaths: files.map((file) => file.path) }
    },
    loadRecipe,
    resolveTargets: (worktreePath, changedPaths, recipe) =>
      resolveWorktreeTargets(worktreePath, changedPaths, recipe, runner),
    onEvent: (event) => broadcast('workspace:state', event),
  })
  registerIpc(session, workspaces)
  void session.restore()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })

  // Worktrees must not outlive the app; quitting waits for their teardown.
  let disposed = false
  app.on('before-quit', (event) => {
    if (disposed) return
    disposed = true
    event.preventDefault()
    void workspaces.disposeAll().finally(() => app.quit())
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    } else {
      // The renderer is gone, so no PR is open anymore; free the disk now.
      void workspaces.disposeAll()
    }
  })
})
