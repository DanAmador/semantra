import type { AuthSession } from "@/shared/auth/AuthProvider";

export const getAuthHeaders = (session: AuthSession | null): HeadersInit => {
  if (!session) return {};

  if (session.isStub) {
    return { "x-user-id": session.user.id };
  }

  return {};
};

/**
 * Who the server sees, for keying its data (#218 review): the stub user's id for a stub session;
 * nobody (null, the "anonymous" key) otherwise, since an Account's session adds nothing to the
 * app's requests yet and the server answers as its default user.
 */
export const requestUserId = (session: AuthSession | null): string | null =>
  session?.isStub ? session.user.id : null;
