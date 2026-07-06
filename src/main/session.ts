import type {
  AuthState,
  ForgeUser,
  PullRequestDetail,
  PullRequestFile,
  PullRequestSummary,
  SignInStart,
} from '../shared/types'
import { ForgeAuthError, type Forge, type TokenSet } from './forge/forge'
import type { TokenStore } from './token-store'

/** Refresh this long before the access token's stated expiry. */
const EXPIRY_MARGIN_MS = 60_000

/**
 * Holds the current forge auth session in the main process: restores the
 * persisted tokens on launch, runs the device-flow sign-in, refreshes the
 * access token when it expires, and is the only place tokens themselves live.
 * The renderer only ever sees AuthState.
 */
export class Session {
  private tokens: TokenSet | null = null
  private user: ForgeUser | null = null
  private pollAbort: AbortController | null = null
  private restoring: Promise<void> | null = null
  private refreshing: Promise<string> | null = null

  constructor(
    private readonly forge: Forge,
    private readonly tokenStore: TokenStore,
    private readonly onChange: (state: AuthState) => void,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): AuthState {
    return this.user ? { status: 'signed-in', user: this.user } : { status: 'signed-out' }
  }

  /** Restore persisted tokens on launch; clears them if they no longer work. */
  restore(): Promise<void> {
    this.restoring ??= this.doRestore()
    return this.restoring
  }

  private async doRestore(): Promise<void> {
    const tokens = await this.tokenStore.load()
    if (!tokens) return
    this.tokens = tokens
    try {
      this.user = await this.forge.getAuthenticatedUser(await this.freshAccessToken())
    } catch (error) {
      this.tokens = null
      if (error instanceof ForgeAuthError) {
        await this.tokenStore.clear()
      }
      // Network errors leave the stored tokens in place; the user just isn't
      // signed in this launch and can retry.
    }
    this.onChange(this.state)
  }

  /**
   * Starts the device flow and resolves as soon as there is a user code to
   * show. Polling continues in the background; onChange fires when it lands.
   */
  async beginSignIn(onError: (message: string) => void): Promise<SignInStart> {
    this.pollAbort?.abort()
    const grant = await this.forge.requestDeviceCode()
    const abort = new AbortController()
    this.pollAbort = abort

    void (async () => {
      try {
        const tokens = await this.forge.pollForAccessToken(grant, abort.signal)
        this.user = await this.forge.getAuthenticatedUser(tokens.accessToken)
        this.tokens = tokens
        await this.tokenStore.save(tokens)
        this.onChange(this.state)
      } catch (error) {
        if (error instanceof ForgeAuthError && error.code === 'cancelled') return
        onError(error instanceof Error ? error.message : 'GitHub sign-in failed')
      }
    })()

    return { userCode: grant.userCode, verificationUri: grant.verificationUri }
  }

  async signOut(): Promise<void> {
    this.pollAbort?.abort()
    this.pollAbort = null
    this.tokens = null
    this.user = null
    await this.tokenStore.clear()
    this.onChange(this.state)
  }

  listOpenPullRequests(): Promise<PullRequestSummary[]> {
    return this.withToken((token) => this.forge.listOpenPullRequests(token))
  }

  getPullRequest(repo: string, number: number): Promise<PullRequestDetail> {
    return this.withToken((token) => this.forge.getPullRequest(token, repo, number))
  }

  listPullRequestFiles(repo: string, number: number): Promise<PullRequestFile[]> {
    return this.withToken((token) => this.forge.listPullRequestFiles(token, repo, number))
  }

  getFileContent(repo: string, path: string, ref: string): Promise<string | null> {
    return this.withToken((token) => this.forge.getFileContent(token, repo, path, ref))
  }

  /** Runs a forge call with a fresh token; signs out if the forge rejects it. */
  private async withToken<T>(call: (token: string) => Promise<T>): Promise<T> {
    if (!this.tokens) {
      throw new Error('Not signed in')
    }
    try {
      return await call(await this.freshAccessToken())
    } catch (error) {
      if (error instanceof ForgeAuthError && error.code === 'unauthorized') {
        await this.signOut()
      }
      throw error
    }
  }

  /** Returns a usable access token, refreshing it first if it has expired. */
  private freshAccessToken(): Promise<string> {
    const tokens = this.tokens
    if (!tokens) {
      return Promise.reject(new Error('Not signed in'))
    }
    if (tokens.expiresAt === null || this.now() < tokens.expiresAt - EXPIRY_MARGIN_MS) {
      return Promise.resolve(tokens.accessToken)
    }
    // Refresh tokens are single-use, so concurrent callers must share one
    // refresh rather than each spending the token.
    this.refreshing ??= this.doRefresh(tokens).finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async doRefresh(tokens: TokenSet): Promise<string> {
    if (!tokens.refreshToken) {
      throw new ForgeAuthError('The GitHub session expired; sign in again', 'unauthorized')
    }
    const refreshed = await this.forge.refreshAccessToken(tokens.refreshToken)
    // Skip if the session changed under us (signed out mid-refresh).
    if (this.tokens === tokens) {
      this.tokens = refreshed
      await this.tokenStore.save(refreshed)
    }
    return refreshed.accessToken
  }
}
