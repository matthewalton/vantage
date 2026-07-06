import { useEffect, useState } from 'react'

import type { AuthState, PullRequestSummary } from '../../shared/types'
import PullRequests from './screens/PullRequests'
import SignIn from './screens/SignIn'
import Workspace from './Workspace'

export default function App() {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [openPr, setOpenPr] = useState<PullRequestSummary | null>(null)

  useEffect(() => {
    void window.vantage.auth.getState().then(setAuth)
    return window.vantage.auth.onStateChanged((state) => {
      setAuth(state)
      // Signing out (or being signed out by a stale token) closes the open PR.
      if (state.status === 'signed-out') setOpenPr(null)
    })
  }, [])

  if (!auth) {
    return (
      <div className="screen centered">
        <p className="placeholder">Loading…</p>
      </div>
    )
  }
  if (auth.status === 'signed-out') {
    return <SignIn />
  }
  if (openPr) {
    // Keyed so opening a different PR mounts a fresh workspace.
    return <Workspace key={openPr.id} pr={openPr} onBack={() => setOpenPr(null)} />
  }
  return <PullRequests user={auth.user} onOpen={setOpenPr} />
}
