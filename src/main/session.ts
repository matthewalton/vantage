import type { AuthState, ForgeUser, PullRequestSummary, SignInStart } from '../shared/types'
import { ForgeAuthError, type Forge } from './forge/forge'
import type { TokenStore } from './token-store'

/**
 * Holds the current forge auth session in the main process: restores the
 * persisted token on launch, runs the device-flow sign-in, and is the only
 * place the token itself lives. The renderer only ever sees AuthState.
 */
export class Session {
  private token: string | null = null
  private user: ForgeUser | null = null
  private pollAbort: AbortController | null = null
  private restoring: Promise<void> | null = null

  constructor(
    private readonly forge: Forge,
    private readonly tokenStore: TokenStore,
    private readonly onChange: (state: AuthState) => void,
  ) {}

  get state(): AuthState {
    return this.user ? { status: 'signed-in', user: this.user } : { status: 'signed-out' }
  }

  /** Restore a persisted token on launch; clears it if it no longer works. */
  restore(): Promise<void> {
    this.restoring ??= this.doRestore()
    return this.restoring
  }

  private async doRestore(): Promise<void> {
    const token = await this.tokenStore.load()
    if (!token) return
    try {
      this.user = await this.forge.getAuthenticatedUser(token)
      this.token = token
    } catch (error) {
      if (error instanceof ForgeAuthError) {
        await this.tokenStore.clear()
      }
      // Network errors leave the token in place; the user just isn't signed
      // in this launch and can retry.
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
        const token = await this.forge.pollForAccessToken(grant, abort.signal)
        this.user = await this.forge.getAuthenticatedUser(token)
        this.token = token
        await this.tokenStore.save(token)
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
    this.token = null
    this.user = null
    await this.tokenStore.clear()
    this.onChange(this.state)
  }

  async listOpenPullRequests(): Promise<PullRequestSummary[]> {
    if (!this.token) {
      throw new Error('Not signed in')
    }
    try {
      return await this.forge.listOpenPullRequests(this.token)
    } catch (error) {
      if (error instanceof ForgeAuthError && error.code === 'unauthorized') {
        await this.signOut()
      }
      throw error
    }
  }
}
