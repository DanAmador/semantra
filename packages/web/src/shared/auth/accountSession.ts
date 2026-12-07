import type { Session } from "@supabase/supabase-js";

import type { AuthSession } from "@/shared/auth/AuthProvider";

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

/**
 * The app's session from Supabase's (#218). The name is the one the provider gave: Google's
 * `full_name`, GitHub's `name`, or failing that GitHub's `user_name`. Only a type comes from
 * supabase-js, so this sits in the entry chunk without it (#218 review).
 */
export const toAuthSession = (session: Session | null): AuthSession | null => {
  if (!session) return null;
  const metadata = (session.user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    user: {
      id: session.user.id,
      email: text(session.user.email),
      name: text(metadata.full_name) ?? text(metadata.name) ?? text(metadata.user_name),
    },
    accessToken: session.access_token,
    isStub: false,
  };
};
