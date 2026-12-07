import { seedsTerritory } from "./territoryLook";
import type { TerritoryNameCandidate, TerritoryNameEntry } from "./territoryNames";

/**
 * Where a territory name sits: each Group's 3D centroid over its visible members, and how far
 * most of them spread from it (#124). Measured from the node pool off the hot path (on a
 * throttle while the layout moves), then projected every frame the camera moves, so a name
 * slides with its territory without a new placement.
 */

/** Per group: centroid x, y, z, spread (world units), visible member count. */
export const NAME_ANCHOR_STRIDE = 5;

/** Share of members inside the spread: a few strays never inflate a Group's screen size. */
const SPREAD_PERCENTILE = 0.8;
const POSITION_STRIDE = 4;

export interface NameAnchorInput {
  /** Node pool layout: x, y, z, opacity per slot. */
  positions: Float32Array;
  /** Group (region) index per slot; negative means no territory. */
  groupOfSlot: Float32Array;
  /** 1 for a slot that seeds although its node is hidden: a member a fold hides (`seedsTerritory`). */
  slotKeeps?: Uint8Array;
  slotCount: number;
  /** Groups to measure (after `remap`). */
  groupCount: number;
  /** Added to every spread, in world units (a lone node's territory still has a size). */
  pad: number;
  /** Region index to the group measured (a region to its family); identity when absent. */
  remap?: ArrayLike<number>;
}

export const measureNameAnchors = ({
  positions,
  groupOfSlot,
  slotKeeps,
  slotCount,
  groupCount,
  pad,
  remap,
}: NameAnchorInput): Float32Array => {
  const anchors = new Float32Array(groupCount * NAME_ANCHOR_STRIDE);
  const groupOf = (slot: number): number => {
    const region = groupOfSlot[slot]!;
    if (!(region >= 0) || !seedsTerritory(positions[slot * POSITION_STRIDE + 3]!, slotKeeps?.[slot] === 1)) return -1;
    const group = remap ? (remap[region] ?? -1) : region;
    return group >= 0 && group < groupCount ? group : -1;
  };

  for (let slot = 0; slot < slotCount; slot += 1) {
    const group = groupOf(slot);
    if (group < 0) continue;
    const o = slot * POSITION_STRIDE;
    const a = group * NAME_ANCHOR_STRIDE;
    anchors[a] += positions[o]!;
    anchors[a + 1] += positions[o + 1]!;
    anchors[a + 2] += positions[o + 2]!;
    anchors[a + 4] += 1;
  }
  for (let group = 0; group < groupCount; group += 1) {
    const a = group * NAME_ANCHOR_STRIDE;
    const count = anchors[a + 4]!;
    if (count > 0) {
      anchors[a] /= count;
      anchors[a + 1] /= count;
      anchors[a + 2] /= count;
    }
  }

  const distances: number[][] = Array.from({ length: groupCount }, () => []);
  for (let slot = 0; slot < slotCount; slot += 1) {
    const group = groupOf(slot);
    if (group < 0) continue;
    const o = slot * POSITION_STRIDE;
    const a = group * NAME_ANCHOR_STRIDE;
    distances[group]!.push(
      Math.hypot(positions[o]! - anchors[a]!, positions[o + 1]! - anchors[a + 1]!, positions[o + 2]! - anchors[a + 2]!),
    );
  }
  distances.forEach((list, group) => {
    if (list.length === 0) return;
    list.sort((x, y) => x - y);
    const spread = list[Math.min(list.length - 1, Math.floor(list.length * SPREAD_PERCENTILE))]!;
    anchors[group * NAME_ANCHOR_STRIDE + 3] = spread + pad;
  });
  return anchors;
};

export interface ScreenAnchor {
  /** CSS pixels from the canvas's top-left corner. */
  x: number;
  y: number;
  /** The Group's spread on screen, CSS pixels. */
  radius: number;
}

const MIN_CLIP_W = 1e-3;

/**
 * One group's anchor on screen, or null when it is behind the camera or has nothing visible.
 * `viewProjection` is projection x view x model (a three.js `Matrix4.elements`),
 * `projectionScaleY` its projection's `elements[5]`.
 */
export const projectNameAnchor = (
  anchors: Float32Array,
  group: number,
  viewProjection: ArrayLike<number>,
  projectionScaleY: number,
  viewport: { width: number; height: number },
  /** Written and returned instead of a new object (the per-frame follow reuses one). */
  out?: ScreenAnchor,
): ScreenAnchor | null => {
  const a = group * NAME_ANCHOR_STRIDE;
  if (!(anchors[a + 4]! > 0)) return null;
  const x = anchors[a]!;
  const y = anchors[a + 1]!;
  const z = anchors[a + 2]!;
  const e = viewProjection;
  const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
  if (w <= MIN_CLIP_W) return null;
  const ndcX = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w;
  const ndcY = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w;
  const target = out ?? { x: 0, y: 0, radius: 0 };
  target.x = (ndcX * 0.5 + 0.5) * viewport.width;
  target.y = (0.5 - ndcY * 0.5) * viewport.height;
  target.radius = (anchors[a + 3]! * projectionScaleY * viewport.height) / (2 * w);
  return target;
};

export interface NameView {
  /** projection x view x model, column-major. */
  viewProjection: ArrayLike<number>;
  projectionScaleY: number;
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
}

/**
 * The names as placement candidates: each entry's anchor on screen, with its visible member
 * count, and, for an inner name, its family's screen size (inner names wait for it). Names with
 * nothing visible, or behind the camera, are left out. `screen` keeps every projected spot, so a
 * shown name can follow the camera without a new placement.
 */
export const nameCandidatesFor = (
  entries: readonly TerritoryNameEntry[],
  anchors: { regions: Float32Array; families: Float32Array },
  familyOfRegion: ArrayLike<number>,
  view: NameView,
  hotKey: string | null,
): { candidates: TerritoryNameCandidate[]; screen: Map<string, ScreenAnchor> } => {
  const viewport = { width: view.width, height: view.height };
  const familyScreen = new Map<number, ScreenAnchor | null>();
  const familyOnScreen = (family: number): ScreenAnchor | null => {
    if (!familyScreen.has(family)) {
      familyScreen.set(
        family,
        projectNameAnchor(anchors.families, family, view.viewProjection, view.projectionScaleY, viewport),
      );
    }
    return familyScreen.get(family)!;
  };

  const candidates: TerritoryNameCandidate[] = [];
  const screen = new Map<string, ScreenAnchor>();
  for (const entry of entries) {
    const { kind, index } = entry.target;
    const source = kind === "family" ? anchors.families : anchors.regions;
    const spot =
      kind === "family"
        ? familyOnScreen(index)
        : projectNameAnchor(source, index, view.viewProjection, view.projectionScaleY, viewport);
    if (!spot) continue;
    screen.set(entry.key, spot);
    const candidate: TerritoryNameCandidate = {
      key: entry.key,
      text: entry.text,
      tier: entry.tier,
      count: source[index * NAME_ANCHOR_STRIDE + 4]!,
      x: spot.x,
      y: spot.y,
      radius: spot.radius,
      hot: entry.key === hotKey,
      ...(entry.other ? { other: true } : {}),
    };
    if (entry.tier === "inner") {
      candidate.parentRadius = familyOnScreen(familyOfRegion[index] ?? -1)?.radius ?? 0;
    }
    candidates.push(candidate);
  }
  return { candidates, screen };
};

/** How much a view may drift, relative to its scale, and still count as the same pose. */
const REST_TOLERANCE = 2e-4;

/**
 * Whether two camera matrices (a view's `matrixWorldInverse`, or a projection) are the same
 * pose for placing names: the sub-pixel creep at the end of a damped camera move is still rest,
 * so names are placed when the move looks finished rather than when the damping reaches zero.
 * Rotation terms compare absolutely; translation terms relative to the camera's distance.
 */
export const viewsClose = (a: ArrayLike<number>, b: ArrayLike<number>, tolerance = REST_TOLERANCE): boolean => {
  const distance = Math.max(1, Math.hypot(a[12]!, a[13]!, a[14]!));
  for (let i = 0; i < 16; i += 1) {
    const scale = i === 12 || i === 13 || i === 14 ? distance : Math.max(1, Math.abs(a[i]!));
    if (Math.abs(a[i]! - b[i]!) > tolerance * scale) return false;
  }
  return true;
};
