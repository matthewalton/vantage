import { useEffect, useState } from 'react'

import { ipcErrorMessage } from '../lib/ipc-error'

type SignInStep =
  | { step: 'idle' }
  | { step: 'starting' }
  | { step: 'pending'; userCode: string; verificationUri: string }
  | { step: 'error'; message: string }

export default function SignIn() {
  const [state, setState] = useState<SignInStep>({ step: 'idle' })
  const [copied, setCopied] = useState(false)

  useEffect(
    () =>
      window.vantage.auth.onSignInError((message) => {
        setState({ step: 'error', message })
      }),
    [],
  )

  const start = async () => {
    setState({ step: 'starting' })
    setCopied(false)
    try {
      const { userCode, verificationUri } = await window.vantage.auth.signIn()
      setState({ step: 'pending', userCode, verificationUri })
    } catch (error) {
      setState({ step: 'error', message: ipcErrorMessage(error, 'GitHub sign-in failed') })
    }
  }

  const copyCode = async (code: string) => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
  }

  return (
    <div className="screen centered">
      <div className="signin-card">
        <h1>Vantage</h1>
        <p className="screen-subtitle">Review pull requests beside the running app</p>

        {state.step === 'pending' ? (
          <>
            <p>Enter this code on GitHub to finish signing in:</p>
            <button
              type="button"
              className="user-code"
              onClick={() => void copyCode(state.userCode)}
              title="Copy code"
            >
              {state.userCode}
            </button>
            <p className="hint">{copied ? 'Copied to clipboard' : 'Click the code to copy it'}</p>
            <button
              type="button"
              className="primary"
              onClick={() => void window.vantage.openExternal(state.verificationUri)}
            >
              Open GitHub
            </button>
            <p className="hint">Waiting for GitHub to confirm…</p>
          </>
        ) : (
          <>
            {state.step === 'error' && <p className="error">{state.message}</p>}
            <button
              type="button"
              className="primary"
              onClick={() => void start()}
              disabled={state.step === 'starting'}
            >
              {state.step === 'starting' ? 'Contacting GitHub…' : 'Sign in with GitHub'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
