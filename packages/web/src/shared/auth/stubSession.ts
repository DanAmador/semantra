import type { AuthSession } from "@/shared/auth/AuthProvider";

export const STUB_SESSION_KEY = "semantra.stubSession";

export interface StubSessionDefaults {
  userId: string;
  email: string;
}

const normalizeText = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
};

export const createStubSession = (
  defaults: StubSessionDefaults,
  email?: string,
): AuthSession => ({
  user: {
    id: defaults.userId,
    email: normalizeText(email) ?? defaults.email,
  },
  accessToken: null,
  isStub: true,
});

export const normalizeStoredStubSession = (
  session: AuthSession | null,
  defaults: StubSessionDefaults,
): AuthSession | null => {
  if (!session) {
    return null;
  }

  const normalizedUserId = normalizeText(session.user?.id);
  const normalizedEmail = normalizeText(session.user?.email);

  return {
    ...session,
    user: {
      ...session.user,
      id: normalizedUserId ?? defaults.userId,
      email: normalizedEmail ?? defaults.email,
    },
    accessToken: session.accessToken ?? null,
    isStub: true,
  };
};
