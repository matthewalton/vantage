import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type {
  AgentEvent,
  AgentState,
  AuthState,
  ClaudeAuthState,
  ClaudeCredentialKind,
  LiveViewBounds,
  PullRequestDetail,
  PullRequestFile,
  PullRequestSummary,
  RepoLocateResult,
  RunnerEvent,
  SignInStart,
  WorkspaceEvent,
} from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  auth: {
    getState: (): Promise<AuthState> => ipcRenderer.invoke('auth:get-state'),
    signIn: (): Promise<SignInStart> => ipcRenderer.invoke('auth:sign-in'),
    signOut: (): Promise<void> => ipcRenderer.invoke('auth:sign-out'),
    onStateChanged: (callback: (state: AuthState) => void): (() => void) =>
      subscribe('auth:state-changed', callback),
    onSignInError: (callback: (message: string) => void): (() => void) =>
      subscribe('auth:sign-in-error', callback),
  },
  prs: {
    list: (): Promise<PullRequestSummary[]> => ipcRenderer.invoke('prs:list'),
    detail: (
      repo: string,
      number: number,
    ): Promise<{ detail: PullRequestDetail; files: PullRequestFile[] }> =>
      ipcRenderer.invoke('prs:detail', repo, number),
    fileContent: (repo: string, path: string, ref: string): Promise<string | null> =>
      ipcRenderer.invoke('prs:file-content', repo, path, ref),
  },
  workspace: {
    open: (repo: string, number: number): Promise<void> =>
      ipcRenderer.invoke('workspace:open', repo, number),
    close: (repo: string, number: number): Promise<void> =>
      ipcRenderer.invoke('workspace:close', repo, number),
    trust: (repo: string): Promise<void> => ipcRenderer.invoke('workspace:trust', repo),
    locateRepo: (repo: string): Promise<RepoLocateResult> =>
      ipcRenderer.invoke('workspace:locate', repo),
    onState: (callback: (event: WorkspaceEvent) => void): (() => void) =>
      subscribe('workspace:state', callback),
  },
  runner: {
    start: (repo: string, number: number, target: string): Promise<void> =>
      ipcRenderer.invoke('runner:start', repo, number, target),
    onState: (callback: (event: RunnerEvent) => void): (() => void) =>
      subscribe('runner:state', callback),
  },
  liveView: {
    attach: (repo: string, number: number, bounds: LiveViewBounds): Promise<void> =>
      ipcRenderer.invoke('live-view:attach', repo, number, bounds),
    setBounds: (bounds: LiveViewBounds): Promise<void> =>
      ipcRenderer.invoke('live-view:set-bounds', bounds),
    detach: (): Promise<void> => ipcRenderer.invoke('live-view:detach'),
  },
  claude: {
    getAuth: (): Promise<ClaudeAuthState> => ipcRenderer.invoke('claude-auth:get'),
    connect: (kind: ClaudeCredentialKind, value: string): Promise<ClaudeAuthState> =>
      ipcRenderer.invoke('claude-auth:connect', kind, value),
    disconnect: (): Promise<ClaudeAuthState> => ipcRenderer.invoke('claude-auth:disconnect'),
  },
  agent: {
    getState: (): Promise<AgentState> => ipcRenderer.invoke('agent:get-state'),
    start: (repo: string, number: number, filePath: string): Promise<void> =>
      ipcRenderer.invoke('agent:start', repo, number, filePath),
    stop: (): Promise<void> => ipcRenderer.invoke('agent:stop'),
    onState: (callback: (event: AgentEvent) => void): (() => void) =>
      subscribe('agent:state', callback),
  },
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
}

export type VantageApi = typeof api

contextBridge.exposeInMainWorld('vantage', api)
