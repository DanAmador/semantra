import type { TourAnchorKey } from "@/entities/query/model/querySequence";

/**
 * Anchors resolve through a dedicated data attribute, never through class
 * names or component-internal selectors. A Tailwind class rename must not be
 * able to silently break a persisted tour, and no third-party (e.g. Joyride)
 * schema leaks into our document format.
 *
 * This is the single resolution point: no other module may build a
 * `[data-tour-anchor=...]` string of its own.
 */
export const TOUR_ANCHOR_ATTR = "data-tour-anchor";

/**
 * The toolbar's overflow button lists, space-separated, the anchor keys of the controls it holds
 * while they are folded (spec R35): a beat whose control is not on the bar points at the ⋯.
 */
export const TOUR_FOLDED_ATTR = "data-tour-folded";

export const anchorSelector = (key: TourAnchorKey): string =>
  `[${TOUR_ANCHOR_ATTR}="${key}"], [${TOUR_FOLDED_ATTR}~="${key}"]`;

/**
 * Spread onto a host element so a mistyped anchor key is a compile error rather
 * than a silent `querySelector` miss at play time. React does not type-check
 * `data-*` attribute values, so writing the string by hand gets no protection.
 */
export const tourAnchorProps = (key: TourAnchorKey) =>
  ({ [TOUR_ANCHOR_ATTR]: key }) as const;

/**
 * Is the anchor's element mounted AND drawn? A beat whose anchor is not on screen plays
 * centred instead. The runner drives Joyride in controlled mode, where a missing target
 * neither advances nor shows a tooltip: the tour just stops. That happens for real on phones,
 * where Share folds into the toolbar's overflow, and for chrome a Scene has not grown yet.
 */
export const isAnchorOnScreen = (key: TourAnchorKey, root: ParentNode = document): boolean => {
  const element = root.querySelector(anchorSelector(key));
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};
