import { contextBridge } from 'electron'

const api = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
}

export type VantageApi = typeof api

contextBridge.exposeInMainWorld('vantage', api)
