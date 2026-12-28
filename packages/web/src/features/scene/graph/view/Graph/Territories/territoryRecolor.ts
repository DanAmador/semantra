import { Color } from "three";

import {
  TERRITORY_PALETTE,
  assignTerritoryHues,
  territoryColorHex,
  territoryShadeHex,
  unionAdjacency,
} from "./territoryColors";
import { spatialAdjacencySteps } from "./territorySpatial";

import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/**
 * Hue recolouring (graph links + spatial contact, `territorySpatial.ts`) runs
 * OFF the render frame. On a dense, interleaved 5,000-node layout the spatial
 * pass alone cost tens of milliseconds, which as a synchronous step in
 * `useFrame` dropped frames every time the layout settled. The frame now only
 * snapshots the inputs (a copy, well under a millisecond) and later applies
 * the finished hue table; the work in between runs in short idle slices.
 */

/**
 * What a recolour reads. `positions` and `slotGroups` are the live buffers; a snapshot copies them.
 *
 * Hues are given per hue unit: a region's family for a nested Grouping (#124), else the region
 * itself. `slotGroups` holds region indices; `unitOfGroup` maps a region to its unit and
 * `shadeOfGroup` gives its rank inside it (0 wears the unit's hue, the rest tints and shades).
 * Without them every region is its own unit.
 */
export interface RecolorSource {
  /** Node pool layout: x, y, z, opacity per slot. */
  positions: Float32Array;
  /** Region index per slot; negative means no territory. */
  slotGroups: Float32Array;
  /** 1 for a slot that seeds although its node is hidden: a member a fold hides (`seedsTerritory`). */
  slotKeeps?: Uint8Array;
  slotCount: number;
  /** Territory reach in world units. */
  radius: number;
  /** Stable key per hue unit (what hues are remembered by). */
  groupKeys: readonly string[];
  /** Units linked by an edge, per unit index. */
  graphAdjacency: readonly (readonly number[])[];
  /** The hues units had last time, by key, so colours stay put. */
  previousHueByKey: ReadonlyMap<string, number>;
  /** Region index to hue unit index; identity when absent. */
  unitOfGroup?: ArrayLike<number>;
  /** Region index to its rank inside its unit; 0 when absent. */
  shadeOfGroup?: ArrayLike<number>;
  /**
   * Per unit, a colour its key fixes (a Band's ramp colour, #211), which it wears instead of a
   * palette hue; null or absent for a category unit.
   */
  fixedColorOfUnit?: readonly (string | null)[];
}

/** A recolour's inputs, frozen at request time. */
export type RecolorSnapshot = RecolorSource & { readonly frozen: true };

export interface RecolorResult {
  /** Hue index per hue unit. */
  hues: number[];
  hueByKey: Map<string, number>;
  /** sRGB hex per region index. */
  colors: string[];
  /** Linear colour per region index, for the GPU palette. */
  linearColors: Color[];
}

const regionCountOf = (groupKeys: readonly string[], unitOfGroup: ArrayLike<number> | undefined): number =>
  unitOfGroup ? unitOfGroup.length : groupKeys.length;

/**
 * Each region's colour: its unit's hue (or the colour its key fixes for it), tinted or shaded by
 * its rank inside the unit.
 */
const regionColors = (
  unitHues: readonly number[],
  regionCount: number,
  unitOfGroup: ArrayLike<number> | undefined,
  shadeOfGroup: ArrayLike<number> | undefined,
  fixedColorOfUnit?: readonly (string | null)[],
): string[] =>
  Array.from({ length: regionCount }, (_unused, region) => {
    const unit = unitOfGroup ? unitOfGroup[region] : region;
    const base = fixedColorOfUnit?.[unit] ?? territoryColorHex(unitHues[unit] ?? 0);
    return territoryShadeHex(base, shadeOfGroup?.[region] ?? 0);
  });

/**
 * Units linked when any of their regions touch: region adjacency folded onto units. Regions of
 * one unit touching each other add nothing (they share a hue on purpose).
 */
const unitAdjacency = (
  regionAdjacency: readonly (readonly number[])[],
  unitOfGroup: ArrayLike<number>,
  unitCount: number,
): number[][] => {
  const sets = Array.from({ length: unitCount }, () => new Set<number>());
  regionAdjacency.forEach((neighbours, region) => {
    const a = unitOfGroup[region];
    if (a === undefined || a < 0 || a >= unitCount) return;
    for (const other of neighbours) {
      const b = unitOfGroup[other];
      if (b === undefined || b < 0 || b >= unitCount || a === b) continue;
      sets[a].add(b);
      sets[b].add(a);
    }
  });
  return sets.map((set) => [...set].sort((x, y) => x - y));
};

/**
 * The cheap on-frame step when groups change: every group's remembered hue by
 * key (a spread palette index for a group never seen before), no adjacency.
 * The full recolour then refines it off the frame.
 */
export const rememberedHueColors = (
  groupKeys: readonly string[],
  hueByKey: ReadonlyMap<string, number>,
  unitOfGroup?: ArrayLike<number>,
  shadeOfGroup?: ArrayLike<number>,
  fixedColorOfUnit?: readonly (string | null)[],
): string[] =>
  regionColors(
    groupKeys.map((key, unit) => hueByKey.get(key) ?? unit % TERRITORY_PALETTE.length),
    regionCountOf(groupKeys, unitOfGroup),
    unitOfGroup,
    shadeOfGroup,
    fixedColorOfUnit,
  );

/** Copy what a recolour needs, so the live pool can keep moving. The only recolour work on the frame. */
export const snapshotForRecolor = (source: RecolorSource): RecolorSnapshot => ({
  positions: source.positions.slice(0, source.slotCount * 4),
  slotGroups: source.slotGroups.slice(0, source.slotCount),
  ...(source.slotKeeps ? { slotKeeps: source.slotKeeps.slice(0, source.slotCount) } : {}),
  slotCount: source.slotCount,
  radius: source.radius,
  groupKeys: source.groupKeys,
  graphAdjacency: source.graphAdjacency,
  previousHueByKey: new Map(source.previousHueByKey),
  ...(source.unitOfGroup ? { unitOfGroup: Array.from(source.unitOfGroup) } : {}),
  ...(source.shadeOfGroup ? { shadeOfGroup: Array.from(source.shadeOfGroup) } : {}),
  ...(source.fixedColorOfUnit ? { fixedColorOfUnit: [...source.fixedColorOfUnit] } : {}),
  frozen: true,
});

function* recolorSteps(snapshot: RecolorSnapshot): Generator<void, RecolorResult, void> {
  const { unitOfGroup, shadeOfGroup, groupKeys, fixedColorOfUnit } = snapshot;
  const regionCount = regionCountOf(groupKeys, unitOfGroup);
  const regionSpatial = yield* spatialAdjacencySteps({
    positions: snapshot.positions,
    slotGroups: snapshot.slotGroups,
    ...(snapshot.slotKeeps ? { slotKeeps: snapshot.slotKeeps } : {}),
    slotCount: snapshot.slotCount,
    groupCount: regionCount,
    radius: snapshot.radius,
  });
  yield;
  const spatial = unitOfGroup ? unitAdjacency(regionSpatial, unitOfGroup, groupKeys.length) : regionSpatial;
  const hues = assignTerritoryHues(
    unionAdjacency(snapshot.graphAdjacency, spatial),
    groupKeys.map((key) => snapshot.previousHueByKey.get(key)),
  );
  const hueByKey = new Map<string, number>();
  groupKeys.forEach((key, unit) => hueByKey.set(key, hues[unit]));
  const colors = regionColors(hues, regionCount, unitOfGroup, shadeOfGroup, fixedColorOfUnit);
  return { hues, hueByKey, colors, linearColors: colors.map((hex) => new Color(hex)) };
}

export interface SliceDeadline {
  /** Milliseconds left in this slice. */
  timeRemaining: () => number;
}

/** Run `slice` soon, off the frame; returns a cancel. */
export type SliceScheduler = (slice: (deadline: SliceDeadline) => void) => () => void;

/** Longest a slice may run, idle time or not, so a slice never costs a frame. */
const SLICE_MS = 4;

const sliceBudget = (start: number) => () => SLICE_MS - (performance.now() - start);

/** Idle time when the browser has it (with a timeout so busy scenes still progress), else short timeouts. */
export const idleSliceScheduler: SliceScheduler = (slice) => {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(
      (deadline) => {
        const capped = sliceBudget(performance.now());
        slice({
          // A timed-out idle callback reports 0 left; it still gets one short slice.
          timeRemaining: deadline.didTimeout ? capped : () => Math.min(deadline.timeRemaining(), capped()),
        });
      },
      { timeout: 200 },
    );
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(() => slice({ timeRemaining: sliceBudget(performance.now()) }), 0);
  return () => clearTimeout(id);
};

interface TerritoryRecolorerOptions {
  scheduler?: SliceScheduler;
  /** Called when a result is ready to apply (the layer asks for a frame here). */
  onResult?: () => void;
}

/**
 * Runs at most one recolour at a time, off the frame. A new `request()`
 * cancels the one in flight (no backlog); the finished result waits in
 * `take()` for the next frame to apply it.
 */
export class TerritoryRecolorer {
  private readonly scheduler: SliceScheduler;
  private readonly onResult: (() => void) | undefined;
  private cancelSlice: (() => void) | null = null;
  private job: Generator<void, RecolorResult, void> | null = null;
  private result: RecolorResult | null = null;

  constructor(options: TerritoryRecolorerOptions = {}) {
    this.scheduler = options.scheduler ?? idleSliceScheduler;
    this.onResult = options.onResult;
  }

  /** Start a recolour from a snapshot, replacing any in flight. Does no colouring work itself. */
  request(snapshot: RecolorSnapshot): void {
    this.cancel();
    this.job = recolorSteps(snapshot);
    this.schedule();
  }

  /** The finished result, once; null while working or after it was taken. */
  take(): RecolorResult | null {
    const result = this.result;
    this.result = null;
    return result;
  }

  get busy(): boolean {
    return this.job !== null;
  }

  cancel(): void {
    this.cancelSlice?.();
    this.cancelSlice = null;
    this.job = null;
    this.result = null;
  }

  private schedule(): void {
    const job = this.job;
    this.cancelSlice = this.scheduler((deadline) => {
      this.cancelSlice = null;
      if (this.job !== job || !job) return;
      // Always make some progress, then keep going while the slice has time.
      let next = job.next();
      while (!next.done && deadline.timeRemaining() > 1) next = job.next();
      if (next.done) {
        this.job = null;
        this.result = next.value;
        this.onResult?.();
        return;
      }
      this.schedule();
    });
  }
}
