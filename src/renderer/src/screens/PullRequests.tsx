import { useCallback, useEffect, useState } from 'react'

import type { ForgeUser, PullRequestSummary } from '../../../shared/types'
import { ipcErrorMessage } from '../lib/ipc-error'
import { relativeTime } from '../lib/relative-time'

type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; prs: PullRequestSummary[] }

interface PullRequestsProps {
  user: ForgeUser
}

export default function PullRequests({ user }: PullRequestsProps) {
  const [state, setState] = useState<ListState>({ status: 'loading' })

  const load = useCallback(() => {
    window.vantage.prs
      .list()
      .then((prs) => setState({ status: 'loaded', prs }))
      .catch((error: unknown) =>
        setState({
          status: 'error',
          message: ipcErrorMessage(error, 'Failed to load pull requests'),
        }),
      )
  }, [])

  const reload = useCallback(() => {
    setState({ status: 'loading' })
    load()
  }, [load])

  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Open pull requests</h1>
        <div className="screen-header-actions">
          <button type="button" onClick={reload} title="Refresh">
            ↻
          </button>
          <div className="user-chip" title={user.name ?? user.login}>
            <img src={user.avatarUrl} alt="" />
            <span>{user.login}</span>
          </div>
          <button type="button" onClick={() => void window.vantage.auth.signOut()}>
            Sign out
          </button>
        </div>
      </header>

      {state.status === 'loading' && <p className="screen-message">Loading pull requests…</p>}
      {state.status === 'error' && (
        <div className="screen-message">
          <p className="error">{state.message}</p>
          <button type="button" className="primary" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      {state.status === 'loaded' &&
        (state.prs.length === 0 ? (
          <p className="screen-message">No open pull requests involve you right now.</p>
        ) : (
          <ul className="pr-list">
            {state.prs.map((pr) => (
              <li key={pr.id}>
                <button
                  type="button"
                  className="pr-row"
                  onClick={() => void window.vantage.openExternal(pr.url)}
                  title="Open on GitHub (in-app review comes next)"
                >
                  <span className="pr-repo">{pr.repo}</span>
                  <span className="pr-title">
                    {pr.title} <span className="pr-number">#{pr.number}</span>
                  </span>
                  <span className="pr-meta">
                    {pr.author} · updated {relativeTime(pr.updatedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  )
}
