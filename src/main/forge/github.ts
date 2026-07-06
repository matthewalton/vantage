import {
  ForgeAuthError,
  type DeviceCodeGrant,
  type Forge,
  type ForgeUser,
  type PullRequestSummary,
} from './forge'

const OAUTH_BASE = 'https://github.com'
const API_BASE = 'https://api.github.com'
const OAUTH_SCOPE = 'repo'

interface GitHubForgeOptions {
  clientId: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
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

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export class GitHubForge implements Forge {
  private readonly clientId: string
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>

  constructor(options: GitHubForgeOptions) {
    this.clientId = options.clientId
    this.fetch = options.fetch ?? fetch
    this.sleep = options.sleep ?? defaultSleep
  }

  async requestDeviceCode(): Promise<DeviceCodeGrant> {
    const body = await this.postForm<DeviceCodeResponse>(`${OAUTH_BASE}/login/device/code`, {
      client_id: this.clientId,
      scope: OAUTH_SCOPE,
    })
    return {
      deviceCode: body.device_code,
      userCode: body.user_code,
      verificationUri: body.verification_uri,
      expiresIn: body.expires_in,
      interval: body.interval,
    }
  }

  async pollForAccessToken(grant: DeviceCodeGrant, signal?: AbortSignal): Promise<string> {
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
        return body.access_token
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

function repoFromApiUrl(repositoryUrl: string): string {
  // e.g. https://api.github.com/repos/owner/name -> owner/name
  const marker = '/repos/'
  const index = repositoryUrl.indexOf(marker)
  return index === -1 ? repositoryUrl : repositoryUrl.slice(index + marker.length)
}
