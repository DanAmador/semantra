import { ASK_LIMIT_REACHED } from "@semantra/core/api";

import { ServerError } from "@/shared/api/serverError";

/** Why the server would not take a question, when the person can do something about it. */
export type AskGate = "sign-in" | "limit";

const SIGN_IN_CODES = new Set(["UNAUTHENTICATED", "SESSION_EXPIRED", "INVALID_SESSION"]);

/** The gate a failed request met, read from the server's answer behind it; undefined for any other failure. */
export const askGateOf = (error: unknown): AskGate | undefined => {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!(cause instanceof ServerError) || !cause.code) return undefined;
  if (cause.code === ASK_LIMIT_REACHED) return "limit";
  return SIGN_IN_CODES.has(cause.code) ? "sign-in" : undefined;
};
