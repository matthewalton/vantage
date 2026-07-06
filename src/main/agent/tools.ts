import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

import type { PullRequestFile, RecipeTarget } from '../../shared/types'
import type { Driver } from '../driver/driver'

const SERVER_NAME = 'vantage'
const FILE_CONTENT_CAP = 40_000
const SEED_OUTPUT_CAP = 4_000

/**
 * Everything the closed toolset needs from the app. Handlers receive this
 * instead of the managers directly so the toolset lists exactly what the
 * agent can reach — the PRD's permission model as a type.
 */
export interface AgentToolDeps {
  driver: Driver
  files(): Promise<PullRequestFile[]>
  /** File content at the PR's head or base commit; null for binary. */
  fileContent(path: string, version: 'head' | 'base'): Promise<string | null>
  /** The running target, for its (fixed, recipe-declared) seed command. */
  target(): RecipeTarget
  /** Runs the recipe target's seed command inside the worktree. */
  runSeed(target: RecipeTarget): Promise<{ code: number | null; output: string }>
}

// The index signature matches MCP's CallToolResult, which allows extra fields.
interface ToolContent {
  [key: string]: unknown
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  >
  isError?: boolean
}

function text(value: string): ToolContent {
  return { content: [{ type: 'text', text: value }] }
}

function failure(error: unknown): ToolContent {
  const message = error instanceof Error ? error.message : String(error)
  return { content: [{ type: 'text', text: message }], isError: true }
}

/**
 * The agent's entire capability surface, as an in-process MCP server: Driver
 * actions on the embedded app, PR diff reading, and the recipe's seed command.
 * Nothing here executes arbitrary input — navigation is origin-confined and
 * the seed command comes from the repo's .vantage.yml, not from the model.
 */
export function createAgentTools(deps: AgentToolDeps) {
  const navigate = tool(
    'browser_navigate',
    'Navigate the embedded app to a path within the running app, e.g. "/settings". Confined to the app\'s own origin.',
    { path: z.string().describe('Path or same-origin URL to open') },
    async ({ path }) => {
      try {
        return text(await deps.driver.navigate(path))
      } catch (error) {
        return failure(error)
      }
    },
  )

  const click = tool(
    'browser_click',
    'Click an element in the embedded app by CSS selector. Get selectors from browser_snapshot first.',
    { selector: z.string().describe('CSS selector of the element to click') },
    async ({ selector }) => {
      try {
        return text(await deps.driver.click(selector))
      } catch (error) {
        return failure(error)
      }
    },
  )

  const fill = tool(
    'browser_fill',
    'Clear a form field in the embedded app and type text into it, by CSS selector.',
    {
      selector: z.string().describe('CSS selector of the input or textarea'),
      text: z.string().describe('Text to type'),
    },
    async ({ selector, text: value }) => {
      try {
        return text(await deps.driver.fill(selector, value))
      } catch (error) {
        return failure(error)
      }
    },
  )

  const screenshot = tool(
    'browser_screenshot',
    'Capture what the embedded app currently shows, exactly as the reviewer sees it.',
    {},
    async () => {
      try {
        const shot = await deps.driver.screenshot()
        return { content: [{ type: 'image', data: shot.data, mimeType: shot.mediaType }] }
      } catch (error) {
        return failure(error)
      }
    },
  )

  const snapshot = tool(
    'browser_snapshot',
    'Text outline of the current page: title, URL, headings, and every visible interactive element with a CSS selector.',
    {},
    async () => {
      try {
        return text(await deps.driver.snapshot())
      } catch (error) {
        return failure(error)
      }
    },
  )

  const listFiles = tool(
    'list_changed_files',
    "The pull request's changed files with status and line counts.",
    {},
    async () => {
      try {
        const files = await deps.files()
        const lines = files.map(
          (file) => `${file.path} — ${file.status}, +${file.additions}/-${file.deletions}`,
        )
        return text(lines.join('\n') || 'No files changed.')
      } catch (error) {
        return failure(error)
      }
    },
  )

  const readFile = tool(
    'read_changed_file',
    "A changed file's content on the PR branch (or on the base branch with version: \"base\", to compare).",
    {
      path: z.string().describe('Path of a changed file, as listed by list_changed_files'),
      version: z
        .enum(['head', 'base'])
        .optional()
        .describe('Which side of the diff to read; defaults to head (the PR branch)'),
    },
    async ({ path, version }) => {
      try {
        const content = await deps.fileContent(path, version ?? 'head')
        if (content === null) return text(`${path} is binary or unavailable at that revision.`)
        if (content.length > FILE_CONTENT_CAP) {
          return text(`${content.slice(0, FILE_CONTENT_CAP)}\n… truncated at ${FILE_CONTENT_CAP} characters`)
        }
        return text(content)
      } catch (error) {
        return failure(error)
      }
    },
  )

  const seed = tool(
    'run_seed',
    "Run the app's seed command (declared in the repo's .vantage.yml) to put data in place. Run at most once per session.",
    {},
    async () => {
      try {
        const target = deps.target()
        if (!target.seed) {
          return text(`The "${target.name}" target declares no seed command.`)
        }
        const result = await deps.runSeed(target)
        const output = result.output.slice(-SEED_OUTPUT_CAP)
        return result.code === 0
          ? text(`Seed finished.\n${output}`)
          : { ...text(`Seed failed (exit code ${result.code}).\n${output}`), isError: true }
      } catch (error) {
        return failure(error)
      }
    },
  )

  const tools = [navigate, click, fill, screenshot, snapshot, listFiles, readFile, seed]
  return {
    server: createSdkMcpServer({ name: SERVER_NAME, version: '1.0.0', tools }),
    /** Fully-qualified names for the allowlist: mcp__vantage__<tool>. */
    allowedTools: tools.map((entry) => `mcp__${SERVER_NAME}__${entry.name}`),
  }
}
