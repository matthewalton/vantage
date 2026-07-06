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

## Layout

The window is three regions: the **diff pane** and the **app pane** side by side (never tabbed — simultaneity is the point), plus a collapsible **agent sidebar**. Panes are resizable and either main pane can maximize.
