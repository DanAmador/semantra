// Collision-free identity for values composed from arbitrary identifiers: each segment is
// length-prefixed so punctuation in a query/node id can't make two distinct tuples collide.
export const encodeCompoundId = (segments: readonly string[]): string =>
  segments.map((segment) => `${segment.length}:${segment}`).join("");
