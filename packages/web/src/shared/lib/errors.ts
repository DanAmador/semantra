/**
 * Narrows an unknown thrown value to a human-readable message, falling back to
 * `fallback` when the value is not an `Error`.
 */
export const errorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error ? err.message : fallback;
