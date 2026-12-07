/**
 * The values the public edition's app build needs (plugin spec R37): the ones the hosted site serves
 * to every browser anyway. Never a secret: a service key here would ship to every install.
 */
export const PUBLIC_ENV_KEYS = ["VITE_SERVER_URL", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"] as const;

export const missingPublicEnv = (env: Record<string, string | undefined>): string[] =>
  PUBLIC_ENV_KEYS.filter((key) => !env[key]?.trim());
