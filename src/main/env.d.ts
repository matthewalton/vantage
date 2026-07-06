/// <reference types="electron-vite/node" />

interface ImportMetaEnv {
  readonly VANTAGE_GITHUB_CLIENT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
