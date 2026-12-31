// A label's pill, its zoom-scaled size and its distance opacity falloff. Which labels
// are drawn at all is LabelInjector's call, through the label budget (`labelBudget.ts`,
// #112); nothing here hides a label. The pill metrics are shared with the budget, which
// estimates each label's box on screen from them.

import { clamp } from "@/shared/lib/math";

/** The pill, in the label's own units (`DraggableLabel` builds it at local scale 1). */
export const LABEL_FONT_SIZE = 26;
export const LABEL_PADDING_X = 9;
export const LABEL_PADDING_Y = 3.5;
/** Long labels wrap onto more lines past this text width. */
export const LABEL_MAX_TEXT_WIDTH = LABEL_FONT_SIZE * 10;
/** Before troika measures the text: a glyph's average advance, and a line's height, per unit of font size. */
export const LABEL_GLYPH_WIDTH = 0.55;
export const LABEL_LINE_HEIGHT = 1.2;
/** The pill's centre sits this far above its node, in the label's units. */
export const LABEL_ANCHOR_OFFSET = 22;

/** World-units-per-pixel at the default camera pose (~0.70); labels scale up/down
 * relative to this reference as the camera zooms, clamped to [MIN, MAX]. */
export const REFERENCE_WORLD_UNITS_PER_PX = 0.7;
export const MIN_ZOOM_SCALE = 0.55;
export const MAX_ZOOM_SCALE = 1.4;

/** The zoom scale `DraggableLabel` applies over the uniform screen size, at a node this many world units per pixel away. */
export const labelZoomScale = (worldUnitsPerPixel: number): number =>
  clamp(REFERENCE_WORLD_UNITS_PER_PX / Math.max(worldUnitsPerPixel, 1e-6), MIN_ZOOM_SCALE, MAX_ZOOM_SCALE);

/** Distance opacity falloff (world units): opaque within NEAR, linear fade to a
 * floor by FAR. Never fully hides a label. */
export const OPACITY_FALLOFF_NEAR = 900;
export const OPACITY_FALLOFF_FAR = 3600;
export const MIN_DISTANCE_OPACITY = 0.32;
/** The names around the plugin's one shown note, at any distance: under its own, still easy to read. */
export const LINK_NAME_OPACITY = 0.75;

/** Design-intended opacity before distance falloff and LabelInjector's spawn-fade multiplier are applied. */
export const TEXT_BASE_OPACITY = 1;
export const BACKGROUND_BASE_OPACITY = 0.78;
/** Behind a numbered name, which is read against the answer: the links and Group names under it do not show through. */
export const NUMBERED_BACKGROUND_OPACITY = 0.94;
export const BORDER_BASE_OPACITY = 0.25;
