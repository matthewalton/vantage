import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface RepoRecord {
  /** Absolute path of the user's local clone (the repo toplevel). */
  path: string
  /** Whether the user accepted the checkout-and-install trust prompt. */
  trusted: boolean
}

export interface RepoRegistry {
  get(repo: string): Promise<RepoRecord | null>
  set(repo: string, record: RepoRecord): Promise<void>
}

function isRepoRecord(value: unknown): value is RepoRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as RepoRecord).path === 'string' &&
    typeof (value as RepoRecord).trusted === 'boolean'
  )
}

/** Plain-JSON store mapping "owner/name" to the local clone and trust choice. */
export function createRepoRegistry(filePath: string): RepoRegistry {
  const load = async (): Promise<Record<string, RepoRecord>> => {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(filePath, 'utf8'))
    } catch {
      return {}
    }
    if (typeof parsed !== 'object' || parsed === null) return {}
    const records: Record<string, RepoRecord> = {}
    for (const [repo, record] of Object.entries(parsed)) {
      if (isRepoRecord(record)) records[repo] = record
    }
    return records
  }

  return {
    async get(repo) {
      return (await load())[repo] ?? null
    },
    async set(repo, record) {
      const all = await load()
      all[repo] = record
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, JSON.stringify(all, null, 2))
    },
  }
}
