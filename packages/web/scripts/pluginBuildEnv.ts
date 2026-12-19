/**
 * The public edition is local only (ticket 292, which supersedes plugin spec R37's hosted values): it
 * signs nobody in and talks to no server, so it reads none of these. Any of them set while it builds
 * (in `plugin-env/`, or the shell) would point a build at an Account, and the build refuses.
 */
export const ACCOUNT_ENV_KEYS = [
  "VITE_SERVER_URL",
  "VITE_AUTH_MODE",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
] as const;

/** The account values `env` sets, by name: none for a public build that may go on. */
export const accountEnvSet = (env: Record<string, string | undefined>): string[] =>
  ACCOUNT_ENV_KEYS.filter((key) => Boolean(env[key]?.trim()));
