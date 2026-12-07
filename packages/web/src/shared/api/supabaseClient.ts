/**
 * Singleton Supabase client, used only as a community data cache, not Supabase auth.
 * `null` whenever env vars are unset; consumers must treat that as "feature off".
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { supabaseProject } from "@/shared/config/supabaseProject";

/**
 * Null when env is unset; a malformed `VITE_SUPABASE_URL` also degrades to null rather than crashing boot.
 *
 * It stays anonymous and makes no auth client of its own (#218): every request goes with the
 * publishable key (an `accessToken` of null falls back to it), so a share or a cached vector never
 * carries an Account's token, and the one auth client in the page is sign-in's
 * (`shared/auth/supabaseAuth.ts`). Two would make Supabase warn about clients sharing a session.
 */
export const supabase: SupabaseClient | null = (() => {
  if (!supabaseProject) return null;
  try {
    return createClient(supabaseProject.url, supabaseProject.publicKey, { accessToken: async () => null });
  } catch {
    return null;
  }
})();

export const isSupabaseConfigured = (): boolean => supabase !== null;
