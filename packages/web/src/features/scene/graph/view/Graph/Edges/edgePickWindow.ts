/** A link answers a right-click only with the cursor this near it, in CSS pixels. */
const ON_PX = 3;
/** ...and every other link at least this much farther off than it is. */
const RIVAL_GAP_PX = 5;

/** How far around the cursor the id pass is read: every pixel either rule asks about. */
export const EDGE_PICK_REACH_PX = ON_PX + RIVAL_GAP_PX;

/**
 * The link that is clearly the nearest thing to the cursor, from the id pass read around it
 * (obsidian-launch 317): between the notes of a big vault nearly every pixel has some link, so the
 * one pixel under the cursor left the graph's own menu out of reach. `slotAt(dx, dy)` is the link
 * drawn that far from the cursor, or null for none. Null when no link is on the cursor, or another
 * is about as near.
 */
export const clearlyNearestSlot = (slotAt: (dx: number, dy: number) => number | null): number | null => {
  const nearest = new Map<number, number>();
  for (let dy = -EDGE_PICK_REACH_PX; dy <= EDGE_PICK_REACH_PX; dy += 1) {
    for (let dx = -EDGE_PICK_REACH_PX; dx <= EDGE_PICK_REACH_PX; dx += 1) {
      const slot = slotAt(dx, dy);
      if (slot === null) continue;
      const distance = Math.hypot(dx, dy);
      if (distance < (nearest.get(slot) ?? Infinity)) nearest.set(slot, distance);
    }
  }
  const [first, second] = [...nearest].sort((a, b) => a[1] - b[1]);
  if (!first || first[1] > ON_PX) return null;
  return second && second[1] < first[1] + RIVAL_GAP_PX ? null : first[0];
};
