/**
 * "Colour nodes" (the Legend's switch on a Grouping line): a node in one of the Outline Grouping's
 * Groups is drawn in its Group's colour. A colour read in the renderer, not a brain attribute, so
 * it is not derivation's to paint (AGENTS.md "derivation is the only painter" is about
 * `isDimmed`/`isHighlighted`-style attributes). The map is built once when its inputs change
 * (`GroupNodeColorSync`), then `writeNodeInstance` reads it per node with a plain `Map.get`.
 */

export const NO_GROUP_NODE_COLORS: ReadonlyMap<string, string> = new Map();

/**
 * Node id to its Group's colour, sRGB hex. A node takes the colour of the deepest Group on its
 * membership path that has one: the line's own `groupColors` first (as territories do), else the
 * published territory colour. A quiet Group (neutral tone: "In no query", a number's "no value")
 * paints nothing unless the line named a colour for it, so its nodes fall through to an outer
 * coloured Group. A node in no coloured Group is left out and keeps its kind colour. Empty when
 * the line does not paint.
 */
export const buildGroupNodeColors = ({
  membership,
  colors,
  groupColors,
  quiet,
  themeHex,
  paints,
}: {
  /** Node id to its Group ids, outermost first (`GroupingMembership.membership`). */
  membership: ReadonlyMap<string, readonly string[]>;
  /** The territories layer's published colours for this line, or null before it publishes. */
  colors: ReadonlyMap<string, string> | null;
  /** The line's `groupColors`. */
  groupColors: Readonly<Record<string, string>> | undefined;
  /** Ids of the quiet Groups (`tone.ramp === "neutral"`); they paint only with a colour in `groupColors`. */
  quiet?: ReadonlySet<string>;
  /**
   * How the canvas draws a Group colour (the territories shift their palette on the dark canvas in
   * the shader, `territoryThemeHex`); a node takes the same, so it matches the territory behind it.
   * Absent = the colour as it is.
   */
  themeHex?: (hex: string) => string;
  paints: boolean;
}): ReadonlyMap<string, string> => {
  if (!paints || (!colors && !groupColors)) return NO_GROUP_NODE_COLORS;
  // One lookup per Group, not per node: the colour a Group paints (lower case), or null.
  const paintOf = new Map<string, string | null>();
  const colorOf = (groupId: string): string | null => {
    let color = paintOf.get(groupId);
    if (color === undefined) {
      const given = groupColors?.[groupId];
      const own = given ?? (quiet?.has(groupId) ? undefined : colors?.get(groupId));
      color = own ? (themeHex ? themeHex(own) : own).toLowerCase() : null;
      paintOf.set(groupId, color);
    }
    return color;
  };
  const map = new Map<string, string>();
  for (const [nodeId, path] of membership) {
    for (let depth = path.length - 1; depth >= 0; depth -= 1) {
      const color = colorOf(path[depth]!);
      if (color) {
        map.set(nodeId, color);
        break;
      }
    }
  }
  return map.size === 0 ? NO_GROUP_NODE_COLORS : map;
};

let held: ReadonlyMap<string, string> = NO_GROUP_NODE_COLORS;

/** The map the renderer reads per node. Never allocates. */
export const getGroupNodeColors = (): ReadonlyMap<string, string> => held;

const sameMap = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, color] of a) if (b.get(id) !== color) return false;
  return true;
};

/** Holds the map; returns whether it differs from the one held (so the caller redraws only then). */
export const setGroupNodeColors = (next: ReadonlyMap<string, string>): boolean => {
  if (sameMap(held, next)) return false;
  held = next;
  return true;
};
