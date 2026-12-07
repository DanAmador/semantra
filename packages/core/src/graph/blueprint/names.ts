/** Plain code-unit order, the same on every machine (unlike `localeCompare`). */
export const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `semantically_similar_to`, `relatedTo`, `looks-like`, `managerID` -> lower-case words. */
export const nameWords = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
