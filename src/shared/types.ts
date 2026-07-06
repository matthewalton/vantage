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

export type WorkspaceStep = 'fetching' | 'checking-out' | 'installing'

export type WorkspaceState =
  | { phase: 'starting' }
  /** No usable local clone is known for the repo; message explains why. */
  | { phase: 'needs-repo'; message: string | null }
  | { phase: 'needs-trust'; repoPath: string }
  | { phase: 'preparing'; step: WorkspaceStep; log: string[] }
  | { phase: 'ready'; worktreePath: string; changedPaths: string[] }
  | { phase: 'error'; message: string; log: string[] }

export interface WorkspaceEvent {
  repo: string
  number: number
  state: WorkspaceState
}

export type RepoLocateResult = { ok: true } | { ok: false; cancelled?: true; message?: string }

export interface SignInStart {
  userCode: string
  verificationUri: string
}
