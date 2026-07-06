// Renderer-facing contract shared across main, preload, and renderer.
// Must stay free of electron/node imports so the web build can use it.

export interface ForgeUser {
  login: string
  name: string | null
  avatarUrl: string
}

export interface PullRequestSummary {
  id: string
  number: number
  title: string
  repo: string
  author: string
  updatedAt: string
  url: string
}

export type AuthState =
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: ForgeUser }

export interface SignInStart {
  userCode: string
  verificationUri: string
}
