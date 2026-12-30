/** Clear space between two discs, as a share of their radii. */
export const SINK_GAP = 1.15;
/** Past this many radii apart, one below the other, the discs no longer read as one picture. */
const MAX_STEP = 3;

export interface ColumnSpot {
  /** From the middle, in the unit of `radius`. */
  right: number;
  up: number;
}

/**
 * `count` discs down two staggered columns, left and right by turns, as large as they get in a pane of
 * this shape and spread over its height. Each stands lower than the last, so the names on their tops
 * are on lines of their own, however long. In a pane narrow enough it comes out as one column.
 */
export const staggeredColumns = (count: number, radius: number, pane: { width: number; height: number }): ColumnSpot[] => {
  const apart = 2 * SINK_GAP;
  /** How far left and right the columns stand, when each disc is `step` radii below the last. */
  const sideFor = (step: number) => Math.sqrt(Math.max(0, apart * apart - step * step)) / 2;
  const scaleFor = (step: number) =>
    Math.min(pane.width / (2 * sideFor(step) + 2), pane.height / ((count - 1) * step + 2));

  // From discs of one column just clear of each other (two steps apart) to all in one line.
  let step = apart / 2;
  for (let tried = step; tried <= apart + 1e-9; tried += apart / 80) if (scaleFor(tried) > scaleFor(step)) step = tried;
  const side = sideFor(step);
  const spread = count > 1 ? (pane.height / scaleFor(step) - 2) / (count - 1) : 0;
  const down = Math.max(step, Math.min(spread, MAX_STEP));
  return Array.from({ length: count }, (_, index) => ({
    right: (index % 2 === 0 ? -side : side) * radius,
    up: ((count - 1) / 2 - index) * down * radius,
  }));
};
