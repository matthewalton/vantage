---
name: verify
description: Launch and drive the Vantage Electron app for runtime verification — build, launch with a CDP port, screenshot and click via a CDP driver script.
---

# Verifying Vantage

Vantage is an electron-vite app. Its surface is the Electron window; drive it over CDP.

## Launch with a debug port

```sh
npx electron-vite dev -- --remote-debugging-port=9223
```

- `pnpm dev -- -- --remote-debugging-port=9223` does NOT forward the flag to Electron; use `npx electron-vite dev -- <flag>` directly.
- **Kill stale instances first** (`ps aux | grep -E 'vantage.*Electron|electron-vite'`). A second instance silently fails to bind the port and you end up driving the old app; CDP websocket connections then hang.
- Wait ~8s, then confirm with `curl -s http://127.0.0.1:9223/json/version`.
- GitHub sign-in needs `VANTAGE_GITHUB_CLIENT_ID` set (see README). For verifying only the device-code screen, GitHub CLI's public client ID `178c6fc778ccc68e1d6a` works.

## Drive it

Use a small Node script (Node ≥22 has global `WebSocket`, no deps): fetch `http://127.0.0.1:9223/json`, pick the `page` target for `http://localhost:5173/`, open its `webSocketDebuggerUrl`, then send `Runtime.evaluate` (e.g. `document.querySelector('button.primary').click()`, or read `document.body.innerText`) and `Page.captureScreenshot`. Add a hard timeout — a hung websocket means you're talking to a zombie instance.

## Flows worth driving

- Sign-in screen renders on first launch (signed out).
- Click "Sign in with GitHub" with no client ID → friendly config error.
- With a client ID → real device code renders with "Open GitHub" + waiting state.
- Completing authorization requires a human GitHub login — hand that step to the user.
- Signed-in: PR list shows repo/title/author/updated; refresh; sign out returns to sign-in.
