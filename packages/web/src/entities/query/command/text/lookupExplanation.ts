/**
 * The one-line explanation carried by a `lookup` proposal, which is also that query's name in
 * the Queries panel. A dependency-free leaf so connector modules can share it without importing
 * the parser.
 *
 * Shared on purpose: the palette synthesises the depth-0 lookup for an already-resolved
 * `Label (Id)` ref synchronously rather than waiting for the confirming round trip, and the
 * two rows must read identically, or the row visibly rewrites itself when the network lands.
 * Depth 1 is what one Enter on a palette entity row runs (#60), and the same plan can come from
 * a connector's own rows, so every author of a lookup uses this sentence: plain words, no
 * "hop" jargon, and "neighbor(s)" spelled as the grammar spells its `+1 neighbor` keyword.
 */
export const lookupExplanation = (label: string, depth: 0 | 1 | 2, sourceName: string): string =>
  depth === 0
    ? `Bring ${label} into the Scene from ${sourceName}.`
    : depth === 1
      ? `Bring ${label} and its neighbors from ${sourceName}.`
      : `Bring ${label} and everything within two steps from ${sourceName}.`;
