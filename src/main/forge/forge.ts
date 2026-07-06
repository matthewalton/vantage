import type {
  ForgeUser,
  PullRequestDetail,
  PullRequestFile,
  PullRequestSummary,
} from '../../shared/types'

export type { ForgeUser, PullRequestDetail, PullRequestFile, PullRequestSummary }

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
  getPullRequest(token: string, repo: string, number: number): Promise<PullRequestDetail>
  listPullRequestFiles(token: string, repo: string, number: number): Promise<PullRequestFile[]>
  /**
   * Text content of a file at a ref, or null when it does not exist there or
   * is binary. Refs come from PullRequestDetail's baseSha/headSha.
   */
  getFileContent(token: string, repo: string, path: string, ref: string): Promise<string | null>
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
