/** Deterministic, key-sorted stringification for detecting force-param changes; object
 *  keys are order-independent, arrays keep order. Exotic values (functions, symbols,
 *  bigints, non-finite numbers) collapse to `"null"` rather than throwing. */
export const stableSignature = (value: unknown): string => {
  if (value === null || value === undefined) return "null";
  const t = typeof value;
  if (t === "number") return Number.isFinite(value) ? String(value) : "null";
  if (t === "boolean") return value ? "true" : "false";
  if (t === "string") return JSON.stringify(value);
  if (t !== "object") return "null";

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSignature(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableSignature(record[key])}`)
    .join(",")}}`;
};
