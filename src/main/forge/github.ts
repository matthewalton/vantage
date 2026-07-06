import {
  ForgeAuthError,
  type DeviceCodeGrant,
  type Forge,
  type ForgeUser,
  type PullRequestDetail,
  type PullRequestFile,
  type PullRequestSummary,
  type TokenSet,
} from './forge'
import type { FileStatus } from '../../shared/types'

const OAUTH_BASE = 'https://github.com'
const API_BASE = 'https://api.github.com'

interface GitHubForgeOptions {
  clientId: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
}

interface AccessTokenResponse {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  error?: string
}

interface UserResponse {
  login: string
  name: string | null
  avatar_url: string
}

interface SearchIssuesResponse {
  items: Array<{
    id: number
    number: number
    title: string
    updated_at: string
    html_url: string
    repository_url: string
    user: { login: string } | null
    pull_request?: { html_url: string }
  }>
}

interface PullResponse {
  number: number
  title: string
  body: string | null
  updated_at: string
  html_url: string
  user: { login: string } | null
  base: { ref: string; sha: string; repo: { full_name: string } }
  head: { ref: string; sha: string }
}

interface PullFileResponse {
  filename: string
  previous_filename?: string
  status: string
  additions: number
  deletions: number
}

const FILES_PER_PAGE = 100
// GitHub stops listing files at 3000; past that the API returns empty pages.
const MAX_FILE_PAGES = 30

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export class GitHubForge implements Forge {
  private readonly clientId: string
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number

  constructor(options: GitHubForgeOptions) {
    this.clientId = options.clientId
    this.fetch = options.fetch ?? fetch
    this.sleep = options.sleep ?? defaultSleep
    this.now = options.now ?? Date.now
  }

  async requestDeviceCode(): Promise<DeviceCodeGrant> {
    // GitHub Apps take no scope; permissions come from the app installation.
    const body = await this.postForm<DeviceCodeResponse>(`${OAUTH_BASE}/login/device/code`, {
      client_id: this.clientId,
    })
    return {
      deviceCode: body.device_code,
      userCode: body.user_code,
      verificationUri: body.verification_uri,
      expiresIn: body.expires_in,
      interval: body.interval,
    }
  }

  async pollForAccessToken(grant: DeviceCodeGrant, signal?: AbortSignal): Promise<TokenSet> {
    let intervalMs = grant.interval * 1000
    const deadline = Date.now() + grant.expiresIn * 1000

    while (Date.now() < deadline) {
      await this.sleep(intervalMs)
      if (signal?.aborted) {
        throw new ForgeAuthError('Sign-in was cancelled', 'cancelled')
      }

      const body = await this.postForm<AccessTokenResponse>(
        `${OAUTH_BASE}/login/oauth/access_token`,
        {
          client_id: this.clientId,
          device_code: grant.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        },
      )

      if (body.access_token) {
        return this.toTokenSet(body.access_token, body)
      }
      switch (body.error) {
        case 'authorization_pending':
          break
        case 'slow_down':
          intervalMs += 5000
          break
        case 'expired_token':
          throw new ForgeAuthError('The device code expired before sign-in completed', 'expired')
        case 'access_denied':
          throw new ForgeAuthError('GitHub sign-in was denied', 'denied')
        default:
          throw new Error(`GitHub device flow failed: ${body.error ?? 'unknown error'}`)
      }
    }
    throw new ForgeAuthError('The device code expired before sign-in completed', 'expired')
  }

  async refreshAccessToken(refreshToken: string): Promise<TokenSet> {
    // Device-flow tokens refresh with just the client ID — no secret needed.
    const body = await this.postForm<AccessTokenResponse>(
      `${OAUTH_BASE}/login/oauth/access_token`,
      {
        client_id: this.clientId,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
    )
    if (!body.access_token) {
      throw new ForgeAuthError('The GitHub session expired; sign in again', 'unauthorized')
    }
    return this.toTokenSet(body.access_token, body)
  }

  private toTokenSet(accessToken: string, body: AccessTokenResponse): TokenSet {
    return {
      accessToken,
      expiresAt: body.expires_in != null ? this.now() + body.expires_in * 1000 : null,
      refreshToken: body.refresh_token ?? null,
    }
  }

  async getAuthenticatedUser(token: string): Promise<ForgeUser> {
    const body = await this.getApi<UserResponse>('/user', token)
    return {
      login: body.login,
      name: body.name ?? null,
      avatarUrl: body.avatar_url,
    }
  }

  async listOpenPullRequests(token: string): Promise<PullRequestSummary[]> {
    const query = encodeURIComponent('is:pr is:open archived:false involves:@me')
    const body = await this.getApi<SearchIssuesResponse>(
      `/search/issues?q=${query}&sort=updated&order=desc&per_page=50`,
      token,
    )
    return body.items.map((item) => ({
      id: String(item.id),
      number: item.number,
      title: item.title,
      repo: repoFromApiUrl(item.repository_url),
      author: item.user?.login ?? 'unknown',
      updatedAt: item.updated_at,
      url: item.pull_request?.html_url ?? item.html_url,
    }))
  }

  async getPullRequest(token: string, repo: string, number: number): Promise<PullRequestDetail> {
    const body = await this.getApi<PullResponse>(`/repos/${repo}/pulls/${number}`, token)
    return {
      number: body.number,
      title: body.title,
      body: body.body ?? '',
      repo: body.base.repo.full_name,
      author: body.user?.login ?? 'unknown',
      updatedAt: body.updated_at,
      url: body.html_url,
      baseRef: body.base.ref,
      headRef: body.head.ref,
      baseSha: body.base.sha,
      headSha: body.head.sha,
    }
  }

  async listPullRequestFiles(
    token: string,
    repo: string,
    number: number,
  ): Promise<PullRequestFile[]> {
    const files: PullRequestFile[] = []
    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
      const batch = await this.getApi<PullFileResponse[]>(
        `/repos/${repo}/pulls/${number}/files?per_page=${FILES_PER_PAGE}&page=${page}`,
        token,
      )
      files.push(
        ...batch.map((file) => ({
          path: file.filename,
          previousPath: file.previous_filename ?? null,
          status: toFileStatus(file.status),
          additions: file.additions,
          deletions: file.deletions,
        })),
      )
      if (batch.length < FILES_PER_PAGE) break
    }
    return files
  }

  async getFileContent(
    token: string,
    repo: string,
    path: string,
    ref: string,
  ): Promise<string | null> {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/')
    const response = await this.fetch(
      `${API_BASE}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
      {
        headers: {
          // Raw media type streams the file itself, up to 100 MB.
          Accept: 'application/vnd.github.raw+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    )
    if (response.status === 401) {
      throw new ForgeAuthError('GitHub token is no longer valid', 'unauthorized')
    }
    if (response.status === 404) return null
    if (!response.ok) {
      throw new Error(`GitHub API request failed: ${response.status} ${path}@${ref}`)
    }
    const text = await response.text()
    return text.includes('\u0000') ? null : text
  }

  private async postForm<T>(url: string, params: Record<string, string>): Promise<T> {
    const response = await this.fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    })
    if (!response.ok) {
      throw new Error(`GitHub OAuth request failed: ${response.status} ${url}`)
    }
    return response.json() as Promise<T>
  }

  private async getApi<T>(path: string, token: string): Promise<T> {
    const response = await this.fetch(`${API_BASE}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
    if (response.status === 401) {
      throw new ForgeAuthError('GitHub token is no longer valid', 'unauthorized')
    }
    if (!response.ok) {
      throw new Error(`GitHub API request failed: ${response.status} ${path}`)
    }
    return response.json() as Promise<T>
  }
}

function toFileStatus(status: string): FileStatus {
  switch (status) {
    case 'added':
    case 'copied':
      return 'added'
    case 'removed':
      return 'removed'
    case 'renamed':
      return 'renamed'
    default:
      return 'modified'
  }
}

function repoFromApiUrl(repositoryUrl: string): string {
  // e.g. https://api.github.com/repos/owner/name -> owner/name
  const marker = '/repos/'
  const index = repositoryUrl.indexOf(marker)
  return index === -1 ? repositoryUrl : repositoryUrl.slice(index + marker.length)
}
