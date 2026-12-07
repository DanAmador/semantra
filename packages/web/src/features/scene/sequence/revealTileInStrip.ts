/** Marks the scroller of the Timeline's steps, a row or a column. The one element a tile may scroll. */
export const FILMSTRIP_SCROLLER_ATTR = "data-filmstrip-scroller";

/**
 * Bring a step's tile into view by scrolling the strip or the column, and nothing else.
 *
 * `scrollIntoView` was the first version, and it scrolls every ancestor that
 * clips the tile, `overflow: hidden` layout included. On a short viewport that
 * shifts the whole scene shell. This adjusts only the scroller's own `scrollLeft`
 * and `scrollTop`, and only by as much as the tile overhangs either edge.
 */
export const revealTileInStrip = (tile: Element): void => {
  const scroller = tile.closest(`[${FILMSTRIP_SCROLLER_ATTR}]`);
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const box = tile.getBoundingClientRect();
  if (box.left < view.left) {
    scroller.scrollLeft -= view.left - box.left;
  } else if (box.right > view.right) {
    scroller.scrollLeft += box.right - view.right;
  }
  // A column (the Timeline Panel in a side group, scene-ux §3.2) scrolls down instead.
  if (box.top < view.top) {
    scroller.scrollTop -= view.top - box.top;
  } else if (box.bottom > view.bottom) {
    scroller.scrollTop += box.bottom - view.bottom;
  }
};
