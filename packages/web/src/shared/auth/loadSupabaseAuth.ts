/**
 * The auth client's module, with supabase-js in it (#218 review): loaded with `import()`, so it is
 * never in the entry chunk, and asked for by supabase mode only, when there is a session to keep or
 * a sign-in to start or finish. The static demo and a signed-out visitor never download it.
 */
export const loadSupabaseAuth = () => import("@/shared/auth/supabaseAuth");
