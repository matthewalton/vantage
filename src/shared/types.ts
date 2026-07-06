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

export interface PullRequestDetail {
  number: number
  title: string
  /** Raw markdown body; empty string when the PR has no description. */
  body: string
  repo: string
  author: string
  updatedAt: string
  url: string
  baseRef: string
  headRef: string
  /** Commit SHAs the diff spans; file contents are fetched at these refs. */
  baseSha: string
  headSha: string
}

export type FileStatus = 'added' | 'modified' | 'removed' | 'renamed'

export interface PullRequestFile {
  path: string
  /** Path before a rename, null otherwise. */
  previousPath: string | null
  status: FileStatus
  additions: number
  deletions: number
}

export type AuthState = { status: 'signed-out' } | { status: 'signed-in'; user: ForgeUser }

export interface SignInStart {
  userCode: string
  verificationUri: string
}
