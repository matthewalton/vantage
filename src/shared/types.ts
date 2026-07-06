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

/** One runnable app described by the repo's .vantage.yml. */
export interface RecipeTarget {
  name: string
  /** pnpm workspace the app lives in. */
  workspace: string
  /** Command that starts the app, run inside the workspace. */
  start: string
  port: number
  /** Path polled until it responds; null means an open port is enough. */
  health: string | null
  /** Command that seeds the app's data; null when the app needs none. */
  seed: string | null
  /** Name of the test-credential entry used to sign in; null for no login. */
  credentials: string | null
  /** docker-compose services the app depends on. */
  services: string[]
}

export interface Recipe {
  targets: RecipeTarget[]
}

export interface RecipeIssue {
  /** Where the problem is, e.g. 'targets.web.port'; '.vantage.yml' for file-level problems. */
  path: string
  message: string
}

export type RecipeLoadResult =
  | { status: 'valid'; recipe: Recipe }
  | { status: 'invalid'; issues: RecipeIssue[] }
  /** No .vantage.yml in the repo — distinct so recipe inference can offer to draft one. */
  | { status: 'missing' }

/** One recipe target the PR's changes reach, with why. */
export interface AffectedTarget {
  /** Recipe target name. */
  name: string
  /** The target's own workspace package has changed files. */
  directlyChanged: boolean
  /** Changed workspace packages the target's app depends on, transitively. */
  via: string[]
}

export type TargetResolution =
  /** Computed from the changed paths and the worktree's package graph; affected may be empty. */
  | { status: 'resolved'; affected: AffectedTarget[]; globalPaths: string[] }
  /** The recipe is missing or invalid, so there are no targets to resolve against. */
  | { status: 'no-recipe' }
  /** The worktree's package graph could not be read. */
  | { status: 'error'; message: string }

export type WorkspaceStep = 'fetching' | 'checking-out' | 'installing'

export type WorkspaceState =
  | { phase: 'starting' }
  /** No usable local clone is known for the repo; message explains why. */
  | { phase: 'needs-repo'; message: string | null }
  | { phase: 'needs-trust'; repoPath: string }
  | { phase: 'preparing'; step: WorkspaceStep; log: string[] }
  | {
      phase: 'ready'
      worktreePath: string
      changedPaths: string[]
      recipe: RecipeLoadResult
      targets: TargetResolution
    }
  | { phase: 'error'; message: string; log: string[] }

export interface WorkspaceEvent {
  repo: string
  number: number
  state: WorkspaceState
}

/**
 * Lifecycle of one target's live app for an open PR: backing services come up,
 * the dev server starts in the worktree, health is polled, then the app runs
 * until the PR closes. 'failed' covers both a launch that never got healthy
 * and a crash afterwards — message says which, log shows why.
 */
export type RunnerState =
  | { phase: 'idle' }
  | { phase: 'starting-services'; target: string; log: string[] }
  | { phase: 'starting'; target: string; log: string[] }
  | { phase: 'healthy'; target: string; url: string; log: string[] }
  | { phase: 'failed'; target: string; message: string; log: string[] }

export interface RunnerEvent {
  repo: string
  number: number
  state: RunnerState
}

/** Which Claude credential form the user connected. */
export type ClaudeCredentialKind = 'api-key' | 'subscription-token'

/** Whether a Claude credential is connected; the secret never reaches the renderer. */
export type ClaudeAuthState =
  | { status: 'disconnected' }
  | { status: 'connected'; kind: ClaudeCredentialKind }

/** One entry in the agent sidebar's transcript. */
export type AgentTranscriptItem =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; detail: string; status: 'running' | 'ok' | 'error' }
  | { kind: 'error'; message: string }

/**
 * One agent session per open PR, at most one at a time: idle until "show me
 * this in the app" starts one, then the transcript grows until the session
 * finishes, fails, or the user stops it (which lands back in 'done').
 */
export type AgentState =
  | { phase: 'idle' }
  | { phase: 'running'; transcript: AgentTranscriptItem[] }
  | { phase: 'done'; transcript: AgentTranscriptItem[] }
  | { phase: 'failed'; message: string; transcript: AgentTranscriptItem[] }

export interface AgentEvent {
  repo: string
  number: number
  state: AgentState
}

/** Renderer-measured rectangle (CSS pixels) the embedded live view must fill. */
export interface LiveViewBounds {
  x: number
  y: number
  width: number
  height: number
}

export type RepoLocateResult = { ok: true } | { ok: false; cancelled?: true; message?: string }

export interface SignInStart {
  userCode: string
  verificationUri: string
}
