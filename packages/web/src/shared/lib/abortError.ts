/**
 * What a stopped request rejects with: the signal's own reason when it is an error (an AbortError unless
 * the caller gave another), else an AbortError. Read by its `name`, not `instanceof`: a DOMException is
 * not an Error of this realm everywhere (a test's page).
 */
export const abortErrorOf = (signal?: AbortSignal): Error => {
  const reason: unknown = signal?.reason;
  if (typeof reason === "object" && reason !== null && "name" in reason && "message" in reason) return reason as Error;
  return new DOMException(reason === undefined ? "Aborted" : String(reason), "AbortError");
};
