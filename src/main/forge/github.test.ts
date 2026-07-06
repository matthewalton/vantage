import { describe, expect, it } from 'vitest'

import { ForgeAuthError, type DeviceCodeGrant } from './forge'
import { GitHubForge } from './github'

type FetchCall = { url: string; init?: RequestInit }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const NOW = 1_751_000_000_000

function forgeWithResponses(responses: Response[]): { forge: GitHubForge; calls: FetchCall[] } {
  const calls: FetchCall[] = []
  const forge = new GitHubForge({
    clientId: 'test-client-id',
    sleep: () => Promise.resolve(),
    now: () => NOW,
    fetch: (input, init) => {
      calls.push({ url: String(input), init })
      const next = responses.shift()
      if (!next) throw new Error('unexpected fetch call')
      return Promise.resolve(next)
    },
  })
  return { forge, calls }
}

const grant: DeviceCodeGrant = {
  deviceCode: 'device-123',
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device',
  expiresIn: 900,
  interval: 5,
}

describe('requestDeviceCode', () => {
  it('posts the client id without a scope and maps the grant', async () => {
    const { forge, calls } = forgeWithResponses([
      jsonResponse({
        device_code: 'device-123',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      }),
    ])

    expect(await forge.requestDeviceCode()).toEqual(grant)
    expect(calls[0].url).toBe('https://github.com/login/device/code')
    expect(String(calls[0].init?.body)).toContain('client_id=test-client-id')
    // GitHub Apps take no scope; permissions come from the app installation.
    expect(String(calls[0].init?.body)).not.toContain('scope')
  })
})

describe('pollForAccessToken', () => {
  it('keeps polling through authorization_pending and slow_down until the token lands', async () => {
    const { forge, calls } = forgeWithResponses([
      jsonResponse({ error: 'authorization_pending' }),
      jsonResponse({ error: 'slow_down' }),
      jsonResponse({ access_token: 'ghu_token', expires_in: 28800, refresh_token: 'ghr_token' }),
    ])

    expect(await forge.pollForAccessToken(grant)).toEqual({
      accessToken: 'ghu_token',
      expiresAt: NOW + 28800 * 1000,
      refreshToken: 'ghr_token',
    })
    expect(calls).toHaveLength(3)
    expect(calls.every((c) => c.url === 'https://github.com/login/oauth/access_token')).toBe(true)
  })

  it('maps a non-expiring token to a set without expiry or refresh token', async () => {
    const { forge } = forgeWithResponses([jsonResponse({ access_token: 'ghu_token' })])

    expect(await forge.pollForAccessToken(grant)).toEqual({
      accessToken: 'ghu_token',
      expiresAt: null,
      refreshToken: null,
    })
  })

  it('fails with an expired error when the device code expires', async () => {
    const { forge } = forgeWithResponses([jsonResponse({ error: 'expired_token' })])

    await expect(forge.pollForAccessToken(grant)).rejects.toMatchObject({
      name: 'ForgeAuthError',
      code: 'expired',
    })
  })

  it('fails with a denied error when the user rejects the request', async () => {
    const { forge } = forgeWithResponses([jsonResponse({ error: 'access_denied' })])

    await expect(forge.pollForAccessToken(grant)).rejects.toMatchObject({ code: 'denied' })
  })

  it('stops when the abort signal fires', async () => {
    const abort = new AbortController()
    abort.abort()
    const { forge, calls } = forgeWithResponses([])

    await expect(forge.pollForAccessToken(grant, abort.signal)).rejects.toMatchObject({
      code: 'cancelled',
    })
    expect(calls).toHaveLength(0)
  })
})

describe('refreshAccessToken', () => {
  it('posts the refresh grant without a secret and maps the rotated token set', async () => {
    const { forge, calls } = forgeWithResponses([
      jsonResponse({ access_token: 'ghu_new', expires_in: 28800, refresh_token: 'ghr_new' }),
    ])

    expect(await forge.refreshAccessToken('ghr_old')).toEqual({
      accessToken: 'ghu_new',
      expiresAt: NOW + 28800 * 1000,
      refreshToken: 'ghr_new',
    })
    expect(calls[0].url).toBe('https://github.com/login/oauth/access_token')
    const body = String(calls[0].init?.body)
    expect(body).toContain('grant_type=refresh_token')
    expect(body).toContain('refresh_token=ghr_old')
    expect(body).toContain('client_id=test-client-id')
    expect(body).not.toContain('client_secret')
  })

  it('raises unauthorized when the refresh token is no longer valid', async () => {
    const { forge } = forgeWithResponses([jsonResponse({ error: 'bad_refresh_token' })])

    await expect(forge.refreshAccessToken('ghr_stale')).rejects.toMatchObject({
      name: 'ForgeAuthError',
      code: 'unauthorized',
    })
  })
})

describe('getAuthenticatedUser', () => {
  it('sends the token and maps the user', async () => {
    const { forge, calls } = forgeWithResponses([
      jsonResponse({ login: 'octocat', name: 'The Octocat', avatar_url: 'https://a.png' }),
    ])

    expect(await forge.getAuthenticatedUser('gho_token')).toEqual({
      login: 'octocat',
      name: 'The Octocat',
      avatarUrl: 'https://a.png',
    })
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer gho_token')
  })

  it('raises unauthorized on a 401 so callers can clear the token', async () => {
    const { forge } = forgeWithResponses([jsonResponse({ message: 'Bad credentials' }, 401)])

    await expect(forge.getAuthenticatedUser('stale')).rejects.toBeInstanceOf(ForgeAuthError)
  })
})

describe('listOpenPullRequests', () => {
  it('maps search results to PR summaries', async () => {
    const { forge, calls } = forgeWithResponses([
      jsonResponse({
        items: [
          {
            id: 42,
            number: 7,
            title: 'Add sign-in',
            updated_at: '2026-07-01T10:00:00Z',
            html_url: 'https://github.com/acme/app/issues/7',
            repository_url: 'https://api.github.com/repos/acme/app',
            user: { login: 'octocat' },
            pull_request: { html_url: 'https://github.com/acme/app/pull/7' },
          },
        ],
      }),
    ])

    expect(await forge.listOpenPullRequests('gho_token')).toEqual([
      {
        id: '42',
        number: 7,
        title: 'Add sign-in',
        repo: 'acme/app',
        author: 'octocat',
        updatedAt: '2026-07-01T10:00:00Z',
        url: 'https://github.com/acme/app/pull/7',
      },
    ])
    expect(calls[0].url).toContain('/search/issues?q=is%3Apr%20is%3Aopen')
  })
})
