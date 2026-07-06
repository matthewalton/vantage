# Vantage

A PR review Mac app that closes the gap between reading a change and seeing it run: the PR diff and the running application side by side, with an AI agent that drives the live app to demonstrate the change.

## Development

```sh
pnpm install
pnpm dev        # launch the app with renderer hot reload
pnpm test       # run the test suite
pnpm lint       # lint
pnpm typecheck  # type-check main, preload, and renderer
```

## GitHub sign-in

Vantage signs in with the OAuth device flow, so it needs a GitHub OAuth App client ID but no secret:

1. Create an OAuth App at <https://github.com/settings/developers> (any homepage/callback URL — the device flow doesn't use the callback).
2. In the app's settings, check **Enable Device Flow**.
3. Put `VANTAGE_GITHUB_CLIENT_ID=<client id>` in `.env.local` (gitignored). A shell-exported `VANTAGE_GITHUB_CLIENT_ID` overrides it at runtime, and a committed default can live in `src/main/config.ts` — client IDs are public identifiers, safe to commit.

The access token is encrypted with Electron `safeStorage` (key held in the macOS Keychain) and stored in the app's user-data directory. Signing out deletes it.

All GitHub I/O lives behind the `Forge` interface (`src/main/forge/forge.ts`); `GitHubForge` is the only module that talks to the GitHub API, so a second forge (GitLab) can slot in later.

## Layout

The window is three regions: the **diff pane** and the **app pane** side by side (never tabbed — simultaneity is the point), plus a collapsible **agent sidebar**. Panes are resizable and either main pane can maximize.
