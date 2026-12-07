import { useCallback, useState } from "react";

import { errorMessage } from "@/shared/lib/errors";

/** Fallback error text for a failed `run`, or a function deriving it from the thrown value. */
type Fallback = string | ((err: unknown) => string);

/**
 * Clears any prior error, flips `pending` on for the duration of `fn`, and on failure resolves
 * the thrown value to a message via `errorMessage`. Callers whose busy state is already owned
 * by a mutation's `isPending` can ignore `pending` here; `run` still clears/sets `error` either way.
 */
export const useAsyncAction = () => {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const run = useCallback(async (fn: () => Promise<void>, fallback: Fallback) => {
    setError(null);
    setPending(true);
    try {
      await fn();
    } catch (err) {
      const fallbackMessage = typeof fallback === "function" ? fallback(err) : fallback;
      setError(errorMessage(err, fallbackMessage));
    } finally {
      setPending(false);
    }
  }, []);

  return { run, pending, error, clearError };
};
