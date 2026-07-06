import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

import icon from '../../assets/icon.png?asset'
import { createClaudeCredentialStore } from './agent/credential-store'
import { AgentSessions } from './agent/session'
import { GITHUB_CLIENT_ID } from './config'
import { Driver } from './driver/driver'
import { GitHubForge } from './forge/github'
import { broadcast, registerIpc } from './ipc'
import { loadRecipe } from './recipe/recipe'
import { probePort, waitForHealthy } from './runner/health'
import { LiveViewManager } from './runner/live-view'
import { startShellProcess } from './runner/process'
import { Runner } from './runner/runner'
import { Session } from './session'
import { loadWorkspaceGraph, resolveWorktreeTargets } from './targets/graph'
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
  // Unpackaged runs (pnpm dev) have no app bundle to supply a dock icon, so
  // the dock shows Electron's default unless it is set at runtime.
  app.dock?.setIcon(icon)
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
  const workspaceDir = async (worktreePath: string, workspace: string): Promise<string | null> => {
    const graph = await loadWorkspaceGraph(worktreePath, runner)
    if (!graph.ok) return null
    // Recipes may name the workspace by package name or by directory,
    // matching the target resolver's interpretation.
    const pkg = graph.packages.find(
      (candidate) => candidate.name === workspace || candidate.dir === workspace,
    )
    return pkg ? join(worktreePath, pkg.dir) : null
  }
  const runners = new Runner({
    commands: runner,
    startProcess: startShellProcess,
    workspaceDir,
    probePort,
    waitForHealthy,
    onEvent: (event) => broadcast('runner:state', event),
  })
  const liveViews = new LiveViewManager()
  const claudeCredentials = createClaudeCredentialStore()
  const agents = new AgentSessions({
    credentials: claudeCredentials,
    pullRequest: (repo, number) => session.getPullRequest(repo, number),
    files: (repo, number) => session.listPullRequestFiles(repo, number),
    worktreePath: (repo, number) => workspaces.readyState(repo, number)?.worktreePath ?? null,
    runningTarget: (repo, number) => {
      const url = runners.currentUrl(repo, number)
      const name = runners.currentTarget(repo, number)
      const ready = workspaces.readyState(repo, number)
      if (!url || !name || ready?.recipe.status !== 'valid') return null
      const target = ready.recipe.recipe.targets.find((entry) => entry.name === name)
      return target ? { target, url } : null
    },
    toolDeps: (repo, number) => ({
      driver: new Driver({
        webContents: () => liveViews.webContents,
        appUrl: () => runners.currentUrl(repo, number),
      }),
      files: () => session.listPullRequestFiles(repo, number),
      fileContent: async (path, version) => {
        const detail = await session.getPullRequest(repo, number)
        const ref = version === 'base' ? detail.baseSha : detail.headSha
        return session.getFileContent(repo, path, ref)
      },
      target: () => {
        const ready = workspaces.readyState(repo, number)
        const name = runners.currentTarget(repo, number)
        if (ready?.recipe.status !== 'valid' || !name) {
          throw new Error('The app is no longer running')
        }
        const target = ready.recipe.recipe.targets.find((entry) => entry.name === name)
        if (!target) throw new Error('The running target vanished from the recipe')
        return target
      },
      runSeed: async (target) => {
        const ready = workspaces.readyState(repo, number)
        if (!ready) throw new Error('The workspace is no longer ready')
        const dir = await workspaceDir(ready.worktreePath, target.workspace)
        if (!dir || !target.seed) throw new Error('There is no seed command to run')
        return runner.run('/bin/sh', ['-c', target.seed], { cwd: dir })
      },
    }),
    onEvent: (event) => broadcast('agent:state', event),
  })
  registerIpc(session, workspaces, runners, liveViews, claudeCredentials, agents)
  void session.restore()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })

  // Neither dev servers nor worktrees may outlive the app; quitting waits for
  // teardown, runners first — a dev server must not run in (or docker-compose
  // read from) a worktree that is being deleted.
  const disposeEverything = (): Promise<void> =>
    runners.disposeAll().then(() => workspaces.disposeAll())
  let disposed = false
  app.on('before-quit', (event) => {
    if (disposed) return
    disposed = true
    event.preventDefault()
    void disposeEverything().finally(() => app.quit())
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    } else {
      // The renderer is gone, so no PR is open anymore; free the processes and
      // disk now.
      liveViews.detach()
      void disposeEverything()
    }
  })
})
