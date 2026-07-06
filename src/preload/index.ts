import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type { AuthState, PullRequestSummary, SignInStart } from '../shared/types'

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
  },
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
}

export type VantageApi = typeof api

contextBridge.exposeInMainWorld('vantage', api)
