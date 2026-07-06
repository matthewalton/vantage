<div align="center">
  <img src="assets/icon.svg" width="140" alt="Vantage icon" />

# Vantage

**See the change, not just the diff.**

A macOS app for reviewing pull requests with the diff and the running application side by side —
and an AI agent that drives the live app to show you exactly where the change surfaces.

![Platform](https://img.shields.io/badge/platform-macOS-black?logo=apple)
![Electron](https://img.shields.io/badge/Electron-43-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green)

</div>

---

## Why Vantage?

Code review has a blind spot: you read a diff, form a mental model of what it *probably* does, and approve. Actually running the branch — checking out the PR, installing dependencies, starting services, clicking through to the affected screen — is enough friction that most reviewers skip it.

Vantage closes that gap. Open a PR and it checks the branch out into an isolated worktree, figures out which app the change affects, launches that app, and puts it **beside** the diff — never behind a tab, because seeing both at once is the point. Then a Claude-powered agent can take the wheel: pick a changed file, press **"Show me in app"**, and the agent reads the change, navigates the live app to where that code surfaces, interacts with it, and finishes with a screenshot and a plain-language explanation — all visibly, in the pane you're watching.

## The window at a glance

```
┌────────────────────────────────────────────────────────────────────┐
│ Vantage                                                            │
├───────────────────────────┬──────────────────────────┬─────────────┤
│  Diff pane                │  App pane                │  Agent      │
│                           │                          │  sidebar    │
│  · PR title, description  │  The PR branch's app,    │             │
│  · Changed-file tree      │  running live in an      │  Narrates   │
│  · Monaco diff editor     │  embedded browser you    │  what it's  │
│    (side-by-side/inline)  │  can click and type in   │  doing as   │
│                           │                          │  it drives  │
│                           │                          │  the app    │
└───────────────────────────┴──────────────────────────┴─────────────┘
```

The diff and app panes sit side by side, are resizable, and either can maximize. The agent sidebar collapses out of the way when you don't need it.

## How a review session works

1. **Sign in and pick a PR.** Vantage lists open pull requests across every repo where its GitHub App is installed.
2. **Browse the diff instantly.** File contents are fetched from GitHub at the PR's base and head SHAs — no checkout needed just to read. Navigate the file tree with `j`/`k`, toggle side-by-side/inline, press `Esc` to go back to the list.
3. **Trust, then check out.** The first time a repo runs code, Vantage asks for confirmation. It then fetches the PR head into a detached [git worktree](https://git-scm.com/docs/git-worktree) (your own clone's branch and files are never touched) and runs `pnpm install`.
4. **Resolve what to run.** From the repo's `.vantage.yml` recipe and its workspace graph, Vantage computes which app targets the changed paths actually affect — a change in a shared package fans out to every app that depends on it.
5. **Launch the app.** Docker-compose services come up, the target's start command runs inside the worktree, and Vantage polls the health endpoint until the app is ready in the pane.
6. **Ask the agent to show you.** Select a changed file and press **▶ Show me in app**. The agent reads the file, drives the embedded browser to where the change surfaces, and narrates each step in the sidebar. You can stop it at any time.
7. **Close the PR.** The dev server's whole process group is killed, services come down, and the worktree is deleted. Nothing leaks.

## Getting started

### Prerequisites

- **macOS** (secrets are stored via the Keychain; the live pane is an embedded Chromium view)
- **Node.js 20+** and **[pnpm](https://pnpm.io)**
- **git**, plus a local clone of each repository you want to review (Vantage creates worktrees from your clone)
- **Docker Desktop** — only if the repos you review declare `services` in their recipe
- A **Claude credential** (API key or Claude subscription) — only for the agent; everything else works without it

### Install and run

```sh
git clone <this repo>
cd vantage
pnpm install
pnpm dev
```

### Set up GitHub sign-in

Vantage signs in with the device flow of a **GitHub App** (not an OAuth App — organisations can install a GitHub App with narrow permissions instead of approving a blanket `repo` scope). It needs the app's client ID but no secret:

1. Create a GitHub App at <https://github.com/settings/apps/new>:
   - Any name and homepage URL; the callback URL is unused by the device flow.
   - Check **Enable Device Flow**.
   - Under **Webhook**, uncheck **Active**.
   - Under **Permissions → Repository permissions**, set **Pull requests: Read-only** (Metadata: Read-only comes with it).
   - Under **Where can this GitHub App be installed?**, choose **Any account**.
2. Put `VANTAGE_GITHUB_CLIENT_ID=<client id>` in `.env.local` (gitignored). A shell-exported `VANTAGE_GITHUB_CLIENT_ID` overrides it at runtime, and a committed default can live in `src/main/config.ts` — client IDs are public identifiers, safe to commit.
3. **Install the app** on each account whose PRs should appear: your own account, and (by an org owner) any organisations. A GitHub App user token only sees repositories where the app is installed *and* the signed-in user has access, so PRs in uninstalled repos silently won't show up.

User access tokens expire after 8 hours; Vantage refreshes them automatically with the rotating refresh token. The token set is encrypted with Electron `safeStorage` (key held in the macOS Keychain) and stored in the app's user-data directory. Signing out deletes it.

### Connect Claude (for the agent)

The agent runs on the [Claude Agent SDK](https://docs.anthropic.com/en/docs/agents-and-tools/claude-agent-sdk) with **your** credential — Vantage never bills. Provide either:

- an **Anthropic API key**, or
- a **subscription token** minted with `claude setup-token` (uses your Claude Pro/Max plan).

Like the GitHub token, the credential is encrypted with `safeStorage` and only ciphertext touches disk.

## Teaching a repo to run: `.vantage.yml`

Vantage learns how to launch a repo's apps from a small recipe file at the repo root. One entry per runnable app:

```yaml
targets:
  web:
    workspace: '@acme/web'   # workspace package that is the app
    start: pnpm dev          # command run in that package's directory
    port: 3000               # where the app listens
    health: /api/health      # optional: path polled until it responds
    seed: pnpm run seed      # optional: data-seeding command the agent may run
    credentials: reviewer    # optional: named test credentials
    services:                # optional: docker-compose services to bring up
      - postgres
      - redis
  admin:
    workspace: '@acme/admin'
    start: pnpm dev --filter admin
    port: 3100
```

| Field         | Required | Meaning                                                                 |
| ------------- | :------: | ----------------------------------------------------------------------- |
| `workspace`   | ✅       | Name of the workspace package containing the app                        |
| `start`       | ✅       | Command that starts the dev server, run in the workspace's directory    |
| `port`        | ✅       | Port the app listens on (integer, 1–65535)                              |
| `health`      | —        | Path polled until healthy before the pane loads (default: port probe)   |
| `seed`        | —        | Command that seeds test data; the agent runs it at most once            |
| `credentials` | —        | Named test credentials for signing in to the app (reserved — parsed but not yet used) |
| `services`    | —        | docker-compose service names to start before, and stop after, the app   |

Validation is strict and friendly: a broken recipe never crashes anything — every problem is reported in the UI with the exact YAML path and what to fix.

**How targets are chosen.** Vantage builds the worktree's workspace graph and maps each changed path to a target:

- A change inside a workspace package affects every target whose app depends on that package, transitively.
- Docs, CI config, licences, and similar inert files affect nothing.
- Repo-level files (the lockfile, root configs) conservatively affect *every* target and are flagged as such.

## Architecture

Electron three-process layout — all privileged work in the main process, the UI in a sandboxed renderer:

```
src/
├── main/              # Electron main process
│   ├── forge/         # Forge interface + GitHubForge (the only module that talks to GitHub)
│   ├── workspace/     # Per-PR worktree lifecycle: locate clone, trust gate, checkout, install, teardown
│   ├── recipe/        # .vantage.yml loading and validation
│   ├── targets/       # Workspace graph + changed-paths → affected-targets resolver
│   ├── runner/        # Services up, start command, health polling, crash watch, embedded live view
│   ├── driver/        # CDP driver for the live pane (navigate, click, fill, snapshot, screenshot)
│   └── agent/         # Claude Agent SDK session, closed toolset, encrypted credential store
├── preload/           # Typed IPC bridge
├── renderer/          # React UI: PR list, diff pane, app pane, agent sidebar
└── shared/            # Types shared across processes
```

Design decisions worth knowing:

- **Forge abstraction.** All GitHub I/O sits behind the `Forge` interface (`src/main/forge/forge.ts`), so a second forge (e.g. GitLab) can slot in without touching the rest of the app.
- **Your clone is read-only to Vantage.** PR checkouts live in detached worktrees under a Vantage-managed directory; your branch and working tree are never modified.
- **Serialized lifecycles.** All work for one PR runs through a queue, so an open enqueued after a close can never race the teardown it depends on — and `stop()` guarantees the process group dies and services come down.

## Security model

- **The PR branch's app is untrusted.** It runs in a fully sandboxed `WebContentsView` — no preload, no Node. External links open in your system browser, never inside the app.
- **Nothing runs without consent.** The first checkout + install for a repo is gated behind an explicit trust prompt.
- **The agent has a closed toolset.** It can drive the embedded pane, read the PR's changed files, and run the recipe's seed command — that's all. No shell, no filesystem, no network. Tools outside the allowlist don't exist as far as the model is concerned.
- **Secrets never touch disk in plaintext.** GitHub tokens and the Claude credential are encrypted with Electron `safeStorage`, keyed by the macOS Keychain.

## Development

```sh
pnpm dev         # launch the app with renderer hot reload
pnpm test        # run the test suite (vitest)
pnpm test:watch  # run tests in watch mode
pnpm lint        # eslint
pnpm typecheck   # type-check main, preload, and renderer
pnpm format      # prettier
pnpm build       # production build
```

## Status

Vantage is early (v0.1.0) and moving quickly. Today it supports GitHub, pnpm-workspace monorepos, and macOS. The Forge interface exists precisely so other forges can follow.

## License

MIT
