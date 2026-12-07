/**
 * How a fold link reads as an aggregate (ticket semantra/supernodes/045): wider for the
 * connections it stands for. Pure, so the width is testable without a GPU.
 *
 * A fold link of `count` connections draws `1 + FOLD_LINK_WIDTH_PER_DOUBLING * log2(count)` times
 * the width an ordinary link has in the same state, up to `FOLD_LINK_WIDTH_MAX`. The log keeps a
 * link of 8 against a link of 2 readable as "more" without a link of 4,000 drowning the Scene,
 * and the cap is reached at about 300 connections.
 */
export const FOLD_LINK_WIDTH_PER_DOUBLING = 0.37;
export const FOLD_LINK_WIDTH_MAX = 4;

export const foldLinkWidthFactor = (count: number | undefined): number => {
  if (count === undefined || !(count > 1)) return 1;
  return Math.min(FOLD_LINK_WIDTH_MAX, 1 + FOLD_LINK_WIDTH_PER_DOUBLING * Math.log2(count));
};

/**
 * What the edge buffer stores: the factor less one, so the zero every slot starts as, and every
 * ordinary link keeps, is a link of its normal width.
 */
export const foldLinkWidthBoost = (link: { fold?: boolean; count?: number }): number =>
  link.fold === true ? foldLinkWidthFactor(link.count) - 1 : 0;
