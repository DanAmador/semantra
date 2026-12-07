import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { hasPendingSignIn, SUPABASE_AUTH_STORAGE_KEY } from "@/shared/auth/authStorage";
import { isSignInPagePath } from "@/shared/auth/signInReturn";
import { supabaseProject } from "@/shared/config/supabaseProject";

let client: SupabaseClient | null | undefined;

/**
 * The one Supabase client that signs in (#218): Google and GitHub through Supabase Auth. This module
 * is loaded with `import()` (#218 review): `AuthProvider` asks for it in supabase mode only, and only
 * with a session to keep or a sign-in to start or finish, so the static demo and a signed-out
 * visitor never download supabase-js. Null when the build names no Supabase project.
 *
 * PKCE: the provider sends the browser back to `/login` with a one-time code, which this client
 * trades for the session as it starts, so no token ever sits in the address. It reads the address
 * only when it starts on `/login` with a sign-in this browser started (the provider's return):
 * otherwise auth-js would take an `?error_description=` or a `#access_token=` for a failed sign-in
 * and delete the stored session, so a crafted link could sign anyone out. The session is kept in
 * local storage and refreshed by the client itself.
 */
export const getSupabaseAuth = (): SupabaseClient | null => {
  if (client !== undefined) return client;
  client = null;
  if (!supabaseProject) return client;
  try {
    client = createClient(supabaseProject.url, supabaseProject.publicKey, {
      auth: {
        flowType: "pkce",
        storageKey: SUPABASE_AUTH_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: isSignInPagePath(window.location.pathname) && hasPendingSignIn(),
      },
    });
  } catch {
    client = null;
  }
  return client;
};
