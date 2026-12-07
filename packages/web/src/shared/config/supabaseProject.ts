const url = import.meta.env.VITE_SUPABASE_URL?.trim();
// `||` not `??`, so an empty-string publishable key still falls back to the legacy anon name.
const publicKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || undefined;

/**
 * The Supabase project this build talks to, or null when the env names none (#218 review). Read
 * here, with nothing of supabase-js, so code in the entry chunk can ask whether there is a project
 * without shipping the client: the community cache (`shared/api/supabaseClient.ts`) and sign-in
 * (`shared/auth/supabaseAuth.ts`) both load supabase-js later, and both read their project here.
 */
export const supabaseProject: { url: string; publicKey: string } | null = url && publicKey ? { url, publicKey } : null;
