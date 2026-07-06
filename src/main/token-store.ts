import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, safeStorage } from 'electron'

// The token is encrypted with safeStorage, whose key lives in the macOS
// Keychain; only the ciphertext is written to userData.
export interface TokenStore {
  load(): Promise<string | null>
  save(token: string): Promise<void>
  clear(): Promise<void>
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
        return safeStorage.decryptString(ciphertext)
      } catch {
        // Key changed or blob corrupted — treat as signed out.
        return null
      }
    },

    async save(token: string) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Keychain-backed encryption is unavailable; refusing to store the token')
      }
      await writeFile(tokenPath(), safeStorage.encryptString(token))
    },

    async clear() {
      await rm(tokenPath(), { force: true })
    },
  }
}
