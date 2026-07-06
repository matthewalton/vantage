import type { ForgeUser, PullRequestSummary } from '../../shared/types'

export type { ForgeUser, PullRequestSummary }

export interface DeviceCodeGrant {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}

export interface TokenSet {
  accessToken: string
  /** Epoch ms when the access token expires, or null if it never does. */
  expiresAt: number | null
  refreshToken: string | null
}

/**
 * All forge (GitHub, later GitLab) I/O goes through this interface.
 * No other module may talk to a forge's API directly.
 */
export interface Forge {
  requestDeviceCode(): Promise<DeviceCodeGrant>
  pollForAccessToken(grant: DeviceCodeGrant, signal?: AbortSignal): Promise<TokenSet>
  refreshAccessToken(refreshToken: string): Promise<TokenSet>
  getAuthenticatedUser(token: string): Promise<ForgeUser>
  listOpenPullRequests(token: string): Promise<PullRequestSummary[]>
}

export class ForgeAuthError extends Error {
  constructor(
    message: string,
    readonly code: 'expired' | 'denied' | 'unauthorized' | 'cancelled',
  ) {
    super(message)
    this.name = 'ForgeAuthError'
  }
}
