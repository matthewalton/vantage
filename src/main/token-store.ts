import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, safeStorage } from 'electron'

import type { TokenSet } from './forge/forge'

// The token set is encrypted with safeStorage, whose key lives in the macOS
// Keychain; only the ciphertext is written to userData.
export interface TokenStore {
  load(): Promise<TokenSet | null>
  save(tokens: TokenSet): Promise<void>
  clear(): Promise<void>
}

function isTokenSet(value: unknown): value is TokenSet {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as TokenSet).accessToken === 'string'
  )
}

export function createTokenStore(): TokenStore {
  const tokenPath = (): string => join(app.getPath('userData'), 'forge-token.bin')

  return {
    async load() {
      let ciphertext: Buffer
      try {
        ciphertext = await readFile(tokenPath())
      } catch {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(safeStorage.decryptString(ciphertext))
        return isTokenSet(parsed) ? parsed : null
      } catch {
        // Key changed, blob corrupted, or a bare token from the pre-GitHub-App
        // format — treat as signed out.
        return null
      }
    },

    async save(tokens: TokenSet) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Keychain-backed encryption is unavailable; refusing to store the token')
      }
      await writeFile(tokenPath(), safeStorage.encryptString(JSON.stringify(tokens)))
    },

    async clear() {
      await rm(tokenPath(), { force: true })
    },
  }
}
