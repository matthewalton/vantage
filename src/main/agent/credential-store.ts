import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, safeStorage } from 'electron'

import type { ClaudeCredentialKind } from '../../shared/types'

export interface ClaudeCredential {
  kind: ClaudeCredentialKind
  value: string
}

/**
 * The user's Claude credential — an API key or a subscription token minted
 * with `claude setup-token`. Same shape as the GitHub token store: encrypted
 * with safeStorage (key in the macOS Keychain), only ciphertext on disk, and
 * Vantage never bills — the credential is the user's own.
 */
export interface ClaudeCredentialStore {
  load(): Promise<ClaudeCredential | null>
  save(credential: ClaudeCredential): Promise<void>
  clear(): Promise<void>
}

function isCredential(value: unknown): value is ClaudeCredential {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as ClaudeCredential
  return (
    (candidate.kind === 'api-key' || candidate.kind === 'subscription-token') &&
    typeof candidate.value === 'string' &&
    candidate.value.length > 0
  )
}

export function createClaudeCredentialStore(): ClaudeCredentialStore {
  const credentialPath = (): string => join(app.getPath('userData'), 'claude-credential.bin')

  return {
    async load() {
      let ciphertext: Buffer
      try {
        ciphertext = await readFile(credentialPath())
      } catch {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(safeStorage.decryptString(ciphertext))
        return isCredential(parsed) ? parsed : null
      } catch {
        // Key changed or blob corrupted — treat as disconnected.
        return null
      }
    },

    async save(credential: ClaudeCredential) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error(
          'Keychain-backed encryption is unavailable; refusing to store the credential',
        )
      }
      await writeFile(credentialPath(), safeStorage.encryptString(JSON.stringify(credential)))
    },

    async clear() {
      await rm(credentialPath(), { force: true })
    },
  }
}
