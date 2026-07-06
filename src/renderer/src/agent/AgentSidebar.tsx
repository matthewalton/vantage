import { useEffect, useRef, useState, type FormEvent } from 'react'

import type {
  AgentState,
  AgentTranscriptItem,
  ClaudeAuthState,
  ClaudeCredentialKind,
  PullRequestSummary,
} from '../../../shared/types'
import { ipcErrorMessage } from '../lib/ipc-error'

/**
 * The Agent pane: the Claude connection surface when disconnected, and the
 * live session transcript once connected. Sessions start from the Diff pane's
 * "Show me in app" action; this pane narrates and can stop them.
 */
export default function AgentSidebar({ pr }: { pr: PullRequestSummary }) {
  const [auth, setAuth] = useState<ClaudeAuthState | null>(null)
  const [agent, setAgent] = useState<AgentState>({ phase: 'idle' })

  useEffect(() => {
    void window.vantage.claude.getAuth().then(setAuth)
    void window.vantage.agent.getState().then(setAgent)
    return window.vantage.agent.onState((event) => {
      if (event.repo === pr.repo && event.number === pr.number) setAgent(event.state)
    })
  }, [pr.repo, pr.number])

  if (!auth) {
    return <p className="placeholder">Loading…</p>
  }
  if (auth.status === 'disconnected') {
    return <ConnectClaude onChanged={setAuth} />
  }
  return <SessionPanel auth={auth} agent={agent} onAuthChanged={setAuth} />
}

const KIND_LABELS: Record<ClaudeCredentialKind, string> = {
  'subscription-token': 'Claude subscription',
  'api-key': 'API key',
}

/**
 * Bring-your-own auth: the credential is the user's — Vantage stores it in the
 * keychain and never bills. A subscription token comes from running
 * `claude setup-token` in a terminal; an API key from the Claude Console.
 */
function ConnectClaude({ onChanged }: { onChanged: (auth: ClaudeAuthState) => void }) {
  const [kind, setKind] = useState<ClaudeCredentialKind>('subscription-token')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const connect = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onChanged(await window.vantage.claude.connect(kind, value))
    } catch (caught) {
      setError(ipcErrorMessage(caught, 'Could not store the credential'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="agent-connect" onSubmit={(event) => void connect(event)}>
      <h3>Connect Claude</h3>
      <p className="placeholder">
        The agent runs on your own Claude account. Nothing is billed by Vantage, and the credential
        stays in your keychain.
      </p>
      <div className="agent-connect-kinds">
        {(Object.keys(KIND_LABELS) as ClaudeCredentialKind[]).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="claude-kind"
              checked={kind === option}
              onChange={() => setKind(option)}
            />
            {KIND_LABELS[option]}
          </label>
        ))}
      </div>
      <p className="hint">
        {kind === 'subscription-token' ? (
          <>
            Run <code>claude setup-token</code> in a terminal and paste the token it prints.
          </>
        ) : (
          <>Paste an API key from the Claude Console.</>
        )}
      </p>
      <input
        type="password"
        placeholder={kind === 'subscription-token' ? 'sk-ant-oat…' : 'sk-ant-api…'}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy || !value.trim()}>
        Connect
      </button>
    </form>
  )
}

interface SessionPanelProps {
  auth: Extract<ClaudeAuthState, { status: 'connected' }>
  agent: AgentState
  onAuthChanged: (auth: ClaudeAuthState) => void
}

function SessionPanel({ auth, agent, onAuthChanged }: SessionPanelProps) {
  const disconnect = async (): Promise<void> => {
    onAuthChanged(await window.vantage.claude.disconnect())
  }

  return (
    <div className="agent-panel">
      <div className="agent-body">
        {agent.phase === 'idle' ? (
          <p className="placeholder">
            Select a changed file in the Diff pane and press “Show me in app” — the agent will
            drive the running app to where that change surfaces.
          </p>
        ) : (
          <Transcript items={agent.transcript} />
        )}
        {agent.phase === 'failed' && <p className="error">{agent.message}</p>}
        {agent.phase === 'done' && <p className="hint agent-finished">Session finished.</p>}
      </div>
      <footer className="agent-footer">
        {agent.phase === 'running' ? (
          <button type="button" className="agent-stop" onClick={() => void window.vantage.agent.stop()}>
            ■ Stop
          </button>
        ) : (
          <span className="hint">{KIND_LABELS[auth.kind]} connected</span>
        )}
        {agent.phase !== 'running' && (
          <button type="button" onClick={() => void disconnect()} title="Remove the stored credential">
            Disconnect
          </button>
        )}
      </footer>
    </div>
  )
}

function Transcript({ items }: { items: AgentTranscriptItem[] }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = ref.current
    if (element) element.scrollTop = element.scrollHeight
  }, [items])

  return (
    <div ref={ref} className="agent-transcript">
      {items.map((item, index) => (
        <TranscriptItem key={index} item={item} />
      ))}
    </div>
  )
}

const TOOL_STATUS_MARKS = { running: '…', ok: '✓', error: '✕' } as const

function TranscriptItem({ item }: { item: AgentTranscriptItem }) {
  switch (item.kind) {
    case 'text':
      return <p className="agent-text">{item.text}</p>
    case 'tool':
      return (
        <p className={`agent-tool agent-tool-${item.status}`}>
          <span className="agent-tool-mark">{TOOL_STATUS_MARKS[item.status]}</span>
          <span className="agent-tool-name">{item.name}</span>
          {item.detail && <code className="agent-tool-detail">{item.detail}</code>}
        </p>
      )
    case 'error':
      return <p className="error">{item.message}</p>
  }
}
