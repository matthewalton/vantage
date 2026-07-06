import { describe, expect, it, vi } from 'vitest'

import type { AuthState } from '../shared/types'
import { ForgeAuthError, type Forge, type TokenSet } from './forge/forge'
import { Session } from './session'
import type { TokenStore } from './token-store'

const NOW = 1_751_000_000_000

const user = { login: 'octocat', name: 'The Octocat', avatarUrl: 'https://a.png' }

const freshTokens: TokenSet = {
  accessToken: 'ghu_fresh',
  expiresAt: NOW + 3_600_000,
  refreshToken: 'ghr_1',
}

const expiredTokens: TokenSet = {
  accessToken: 'ghu_stale',
  expiresAt: NOW - 1,
  refreshToken: 'ghr_1',
}

const rotatedTokens: TokenSet = {
  accessToken: 'ghu_rotated',
  expiresAt: NOW + 28_800_000,
  refreshToken: 'ghr_2',
}

function makeForge(overrides: Partial<Forge> = {}): Forge {
  return {
    requestDeviceCode: vi.fn(),
    pollForAccessToken: vi.fn(),
    refreshAccessToken: vi.fn().mockResolvedValue(rotatedTokens),
    getAuthenticatedUser: vi.fn().mockResolvedValue(user),
    listOpenPullRequests: vi.fn().mockResolvedValue([]),
    getPullRequest: vi.fn(),
    listPullRequestFiles: vi.fn().mockResolvedValue([]),
    getFileContent: vi.fn().mockResolvedValue(null),
    ...overrides,
  }
}

function makeStore(initial: TokenSet | null): TokenStore & { tokens: TokenSet | null } {
  const store = {
    tokens: initial,
    load: async () => store.tokens,
    save: async (tokens: TokenSet) => {
      store.tokens = tokens
    },
    clear: async () => {
      store.tokens = null
    },
  }
  return store
}

function makeSession(
  forge: Forge,
  store: TokenStore,
): { session: Session; states: AuthState[]; clock: { now: number } } {
  const states: AuthState[] = []
  const clock = { now: NOW }
  const session = new Session(
    forge,
    store,
    (state) => states.push(state),
    () => clock.now,
  )
  return { session, states, clock }
}

describe('restore', () => {
  it('signs in with a stored unexpired token without refreshing', async () => {
    const forge = makeForge()
    const { session } = makeSession(forge, makeStore(freshTokens))

    await session.restore()

    expect(session.state).toEqual({ status: 'signed-in', user })
    expect(forge.refreshAccessToken).not.toHaveBeenCalled()
    expect(forge.getAuthenticatedUser).toHaveBeenCalledWith('ghu_fresh')
  })

  it('refreshes an expired token and persists the rotated set', async () => {
    const forge = makeForge()
    const store = makeStore(expiredTokens)
    const { session } = makeSession(forge, store)

    await session.restore()

    expect(session.state).toEqual({ status: 'signed-in', user })
    expect(forge.refreshAccessToken).toHaveBeenCalledWith('ghr_1')
    expect(forge.getAuthenticatedUser).toHaveBeenCalledWith('ghu_rotated')
    expect(store.tokens).toEqual(rotatedTokens)
  })

  it('clears stored tokens when the refresh token is rejected', async () => {
    const forge = makeForge({
      refreshAccessToken: vi.fn().mockRejectedValue(new ForgeAuthError('expired', 'unauthorized')),
    })
    const store = makeStore(expiredTokens)
    const { session } = makeSession(forge, store)

    await session.restore()

    expect(session.state).toEqual({ status: 'signed-out' })
    expect(store.tokens).toBeNull()
  })
})

describe('listOpenPullRequests', () => {
  it('refreshes an expired token before calling the forge', async () => {
    const forge = makeForge()
    const store = makeStore(expiredTokens)
    const { session } = makeSession(forge, store)
    await session.restore()
    vi.mocked(forge.listOpenPullRequests).mockClear()

    await session.listOpenPullRequests()

    expect(forge.listOpenPullRequests).toHaveBeenCalledWith('ghu_rotated')
  })

  it('shares one refresh across concurrent callers (refresh tokens are single-use)', async () => {
    const forge = makeForge()
    const store = makeStore(freshTokens)
    const { session, clock } = makeSession(forge, store)
    await session.restore()

    // Let the signed-in session's token expire, then hit it twice at once.
    clock.now = freshTokens.expiresAt! + 1
    await Promise.all([session.listOpenPullRequests(), session.listOpenPullRequests()])

    expect(forge.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(forge.listOpenPullRequests).toHaveBeenCalledWith('ghu_rotated')
    expect(store.tokens).toEqual(rotatedTokens)
  })
})
