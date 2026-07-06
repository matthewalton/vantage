import { useEffect, useState } from 'react'

import type { AuthState } from '../../shared/types'
import PullRequests from './screens/PullRequests'
import SignIn from './screens/SignIn'

export default function App() {
  const [auth, setAuth] = useState<AuthState | null>(null)

  useEffect(() => {
    void window.vantage.auth.getState().then(setAuth)
    return window.vantage.auth.onStateChanged(setAuth)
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
  return <PullRequests user={auth.user} />
}
