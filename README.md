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

Vantage signs in with the device flow of a **GitHub App** (not an OAuth App — organisations can install a GitHub App with narrow permissions instead of approving a blanket `repo` scope). It needs the app's client ID but no secret:

1. Create a GitHub App at <https://github.com/settings/apps/new>:
   - Any name and homepage URL; the callback URL is unused by the device flow.
   - Check **Enable Device Flow**.
   - Under **Webhook**, uncheck **Active**.
   - Under **Permissions → Repository permissions**, set **Pull requests: Read-only** (Metadata: Read-only comes with it).
   - Under **Where can this GitHub App be installed?**, choose **Any account**.
2. Put `VANTAGE_GITHUB_CLIENT_ID=<client id>` in `.env.local` (gitignored). A shell-exported `VANTAGE_GITHUB_CLIENT_ID` overrides it at runtime, and a committed default can live in `src/main/config.ts` — client IDs are public identifiers, safe to commit.
3. **Install the app** on each account whose PRs should appear: your own account, and (by an org owner) any organisations. A GitHub App user token only sees repositories where the app is installed *and* the signed-in user has access, so PRs in uninstalled repos silently won't show up.

User access tokens expire after 8 hours; Vantage refreshes them automatically with the rotating refresh token (device-flow apps refresh without a client secret). The token set is encrypted with Electron `safeStorage` (key held in the macOS Keychain) and stored in the app's user-data directory. Signing out deletes it.

All GitHub I/O lives behind the `Forge` interface (`src/main/forge/forge.ts`); `GitHubForge` is the only module that talks to the GitHub API, so a second forge (GitLab) can slot in later.

## Layout

The window is three regions: the **diff pane** and the **app pane** side by side (never tabbed — simultaneity is the point), plus a collapsible **agent sidebar**. Panes are resizable and either main pane can maximize.

## Reviewing a PR

Opening a PR from the list fills the diff pane: metadata and rendered description up top, a changed-file tree (single-child directories collapse, GitHub-style), and a Monaco diff editor with side-by-side/inline toggle. File contents are fetched from the forge at the PR's base and head SHAs — no local checkout involved — and cached per file, so navigation is instant on revisit. `j`/`k` walk the file tree in display order; `Esc` returns to the PR list. Binary or unavailable files fall back to a link out to GitHub.
