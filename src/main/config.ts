// The GitHub App device flow needs a client ID but no secret, so this is safe
// to ship.
// Precedence: shell env (runtime override) > .env/.env.local (baked in at
// build time via envPrefix) > committed default.
const DEFAULT_GITHUB_CLIENT_ID = ''

export const GITHUB_CLIENT_ID =
  process.env.VANTAGE_GITHUB_CLIENT_ID ??
  import.meta.env.VANTAGE_GITHUB_CLIENT_ID ??
  DEFAULT_GITHUB_CLIENT_ID
