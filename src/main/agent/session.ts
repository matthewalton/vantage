import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

import type {
  AgentEvent,
  AgentState,
  AgentTranscriptItem,
  PullRequestDetail,
  PullRequestFile,
  RecipeTarget,
} from '../../shared/types'
import { commandEnv } from '../workspace/command'
import type { ClaudeCredentialStore } from './credential-store'
import { showMePrompt, SYSTEM_PROMPT } from './prompt'
import { createAgentTools, type AgentToolDeps } from './tools'

/**
 * Built-in Agent SDK tools, denied by bare name so their definitions never
 * reach the model. Belt and braces with permissionMode 'dontAsk' plus the
 * explicit allowlist: a tool outside the closed set is unknown to the model,
 * and would be denied without prompting even if requested.
 */
const BUILT_IN_TOOLS = [
  'Bash',
  'BashOutput',
  'KillShell',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
  'Task',
  'Agent',
  'TodoWrite',
  'AskUserQuestion',
  'Monitor',
  'ExitPlanMode',
  'Skill',
  'SlashCommand',
  'ListMcpResources',
  'ReadMcpResource',
]

const MAX_TURNS = 40

export interface AgentSessionDeps {
  credentials: ClaudeCredentialStore
  toolDeps(repo: string, number: number): AgentToolDeps
  pullRequest(repo: string, number: number): Promise<PullRequestDetail>
  files(repo: string, number: number): Promise<PullRequestFile[]>
  /** The ready worktree; null while the workspace is still preparing. */
  worktreePath(repo: string, number: number): string | null
  /** The running recipe target and its URL; null until the app is healthy. */
  runningTarget(repo: string, number: number): { target: RecipeTarget; url: string } | null
  onEvent(event: AgentEvent): void
}

interface ActiveSession {
  repo: string
  number: number
  interrupt(): Promise<void>
  endInput(): void
  transcript: AgentTranscriptItem[]
  stopRequested: boolean
}

/** Streaming input the SDK requires for interrupt(): push, then end to finish. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private closed = false

  push(message: SDKUserMessage): void {
    this.queue.push(message)
    this.wake?.()
  }

  end(): void {
    this.closed = true
    this.wake?.()
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      while (this.queue.length > 0) yield this.queue.shift()!
      if (this.closed) return
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
      this.wake = null
    }
  }
}

/**
 * Hosts the Claude Agent SDK in the main process, one session at a time (one
 * PR is open at a time). The model's capabilities are the closed toolset from
 * createAgentTools: built-ins are stripped from context, everything outside
 * the allowlist is denied without prompting, and the SDK subprocess runs in
 * the PR's worktree with only the user's own credential in its environment.
 */
export class AgentSessions {
  private active: ActiveSession | null = null
  private lastState: AgentState = { phase: 'idle' }

  constructor(private readonly deps: AgentSessionDeps) {}

  state(): AgentState {
    return this.lastState
  }

  /** Starts "show me this file in the app"; progress arrives via onEvent. */
  async start(repo: string, number: number, filePath: string): Promise<void> {
    if (this.active) return // The sidebar disables the action; a race here is harmless.

    const credential = await this.deps.credentials.load()
    if (!credential) {
      this.emit(repo, number, {
        phase: 'failed',
        message: 'Connect Claude in the Agent sidebar first.',
        transcript: [],
      })
      return
    }
    const worktreePath = this.deps.worktreePath(repo, number)
    const running = this.deps.runningTarget(repo, number)
    if (!worktreePath || !running) {
      this.emit(repo, number, {
        phase: 'failed',
        message: 'The app has to be running in the App pane before the agent can drive it.',
        transcript: [],
      })
      return
    }

    const [detail, files] = await Promise.all([
      this.deps.pullRequest(repo, number),
      this.deps.files(repo, number),
    ])
    const { server, allowedTools } = createAgentTools(this.deps.toolDeps(repo, number))

    // Only the chosen credential reaches the subprocess; the other variable is
    // dropped so a stray key in Vantage's own environment can never win.
    const env = commandEnv()
    delete env.ANTHROPIC_API_KEY
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    if (credential.kind === 'api-key') env.ANTHROPIC_API_KEY = credential.value
    else env.CLAUDE_CODE_OAUTH_TOKEN = credential.value

    const options: Options = {
      cwd: worktreePath,
      env,
      // Nothing loads from the repo or the user's ~/.claude — the branch under
      // review must not be able to inject instructions or hooks.
      settingSources: [],
      systemPrompt: SYSTEM_PROMPT,
      mcpServers: { vantage: server },
      allowedTools,
      disallowedTools: BUILT_IN_TOOLS,
      permissionMode: 'dontAsk',
      maxTurns: MAX_TURNS,
    }

    const input = new InputQueue()
    input.push({
      type: 'user',
      message: {
        role: 'user',
        content: showMePrompt({
          detail,
          files,
          filePath,
          targetName: running.target.name,
          appUrl: running.url,
        }),
      },
      parent_tool_use_id: null,
    } as SDKUserMessage)

    const session = query({ prompt: input, options })
    const active: ActiveSession = {
      repo,
      number,
      interrupt: () => session.interrupt(),
      endInput: () => input.end(),
      transcript: [],
      stopRequested: false,
    }
    this.active = active
    this.emit(repo, number, { phase: 'running', transcript: [] })

    try {
      for await (const message of session) {
        this.consume(active, message)
      }
      // A stopped session ends without a result message we acted on.
      if (this.active === active) {
        this.finish(active, active.stopRequested ? { phase: 'done' } : null)
      }
    } catch (error) {
      if (this.active === active) {
        this.finish(active, {
          phase: 'failed',
          message: active.stopRequested ? 'Stopped.' : describeSessionError(error),
        })
      }
    }
  }

  /** Stops the running session; the reviewer keeps the transcript so far. */
  async stop(): Promise<void> {
    const active = this.active
    if (!active) return
    active.stopRequested = true
    active.transcript.push({ kind: 'text', text: 'Stopped by the reviewer.' })
    this.emit(active.repo, active.number, { phase: 'running', transcript: [...active.transcript] })
    active.endInput()
    try {
      await active.interrupt()
    } catch {
      // The session may already be finishing; the pump loop settles the state.
    }
  }

  private consume(active: ActiveSession, message: unknown): void {
    const msg = message as {
      type: string
      subtype?: string
      result?: string
      message?: { content?: unknown }
    }
    if (msg.type === 'assistant') {
      for (const block of contentBlocks(msg.message)) {
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          active.transcript.push({ kind: 'text', text: block.text })
        } else if (block.type === 'tool_use') {
          active.transcript.push({
            kind: 'tool',
            id: String(block.id),
            ...describeToolCall(String(block.name), block.input),
            status: 'running',
          })
        }
      }
    } else if (msg.type === 'user') {
      // Tool results echo back as user messages; they settle the tool items.
      for (const block of contentBlocks(msg.message)) {
        if (block.type !== 'tool_result') continue
        const item = active.transcript.find(
          (entry) => entry.kind === 'tool' && entry.id === block.tool_use_id,
        )
        if (item?.kind === 'tool') item.status = block.is_error ? 'error' : 'ok'
      }
    } else if (msg.type === 'result') {
      active.endInput()
      this.finish(
        active,
        msg.subtype === 'success' || active.stopRequested
          ? { phase: 'done' }
          : { phase: 'failed', message: describeResultError(msg.subtype, msg.result) },
      )
      return
    } else {
      return // init and other system messages carry nothing for the transcript
    }
    this.emit(active.repo, active.number, { phase: 'running', transcript: [...active.transcript] })
  }

  private finish(
    active: ActiveSession,
    outcome: { phase: 'done' } | { phase: 'failed'; message: string } | null,
  ): void {
    if (this.active !== active) return
    this.active = null
    active.endInput()
    const transcript = [...active.transcript]
    const state: AgentState =
      outcome === null || outcome.phase === 'done'
        ? { phase: 'done', transcript }
        : { phase: 'failed', message: outcome.message, transcript }
    this.emit(active.repo, active.number, state)
  }

  private emit(repo: string, number: number, state: AgentState): void {
    this.lastState = state
    this.deps.onEvent({ repo, number, state })
  }
}

interface Block {
  type: string
  text?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  is_error?: boolean
}

function contentBlocks(message: { content?: unknown } | undefined): Block[] {
  const content = message?.content
  return Array.isArray(content) ? (content as Block[]) : []
}

/** Human labels for the transcript — tool names are an implementation detail. */
function describeToolCall(name: string, input: unknown): { name: string; detail: string } {
  const args = (input ?? {}) as Record<string, unknown>
  const short = name.replace(/^mcp__vantage__/, '')
  switch (short) {
    case 'browser_navigate':
      return { name: 'Navigate', detail: String(args.path ?? '') }
    case 'browser_click':
      return { name: 'Click', detail: String(args.selector ?? '') }
    case 'browser_fill':
      return { name: 'Fill', detail: String(args.selector ?? '') }
    case 'browser_screenshot':
      return { name: 'Screenshot', detail: '' }
    case 'browser_snapshot':
      return { name: 'Read page', detail: '' }
    case 'list_changed_files':
      return { name: 'List changed files', detail: '' }
    case 'read_changed_file':
      return { name: 'Read file', detail: String(args.path ?? '') }
    case 'run_seed':
      return { name: 'Seed data', detail: '' }
    default:
      return { name: short, detail: '' }
  }
}

function describeResultError(subtype: string | undefined, result: string | undefined): string {
  if (subtype === 'error_max_turns') {
    return `The agent hit the ${MAX_TURNS}-turn limit before finishing.`
  }
  return result?.trim() || 'The agent session ended with an error.'
}

function describeSessionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/401|authentication|api key|oauth/i.test(message)) {
    return 'Claude rejected the credential — reconnect it in the Agent sidebar.'
  }
  return message
}
