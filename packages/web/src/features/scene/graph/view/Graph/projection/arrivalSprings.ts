import { now as clockNow } from "@/shared/lib/deterministicClock";

/**
 * Arrivals: the mirror of removal fades (`removalFades.ts`). The nodes one projection pass brings
 * into the Scene (a Dataset loading, a Timeline step growing, a Query switched on) do not pop in
 * at full size: each springs from nothing to a little past its size and settles, fades in, and
 * glides out of a neighbour already on screen toward where the layout puts it. A pass's nodes
 * arrive one after another, a ripple capped at `ARRIVAL_STAGGER_MAX_MS`.
 *
 * Purely visual, like a removal ghost: the projection, the simulation, labels and counts all hold
 * the node from its first frame; only how the render draws it (`writeNodeInstance`) eases in. So
 * the Scene stays a function of its sources and queries.
 *
 * A pass past `MAX_SPRING_NODES` only fades in (no spring, no glide, no neighbour search), and
 * reduced motion makes every pass a short fade, all at once. Off under vitest unless a test opts
 * in, so tests that do not care see nodes land at once.
 */

/** How long a node's spring takes to settle; it is snapped to its size at the end. */
export const ARRIVAL_MS = 600;

/** How long a node fades in when it only fades (a big pass, or reduced motion). */
export const ARRIVAL_FADE_ONLY_MS = 180;

/** The gap between two nodes of one pass starting to arrive... */
export const ARRIVAL_STAGGER_STEP_MS = 12;

/** ...shrunk so the last node of a pass starts no later than this after the first. */
export const ARRIVAL_STAGGER_MAX_MS = 400;

/**
 * The most nodes one pass springs and glides. A bigger pass only fades: no neighbour search, and
 * the spring's overshoot reads as noise across thousands of dots anyway.
 */
export const MAX_SPRING_NODES = 3_000;

/** The spring: damping 0.56 overshoots about 12%; 11.9 rad/s settles it inside `ARRIVAL_MS`. */
const DAMPING = 0.56;
const OMEGA = 11.9;
const OMEGA_DAMPED = OMEGA * Math.sqrt(1 - DAMPING * DAMPING);
const DECAY = DAMPING * OMEGA;
const SINE_WEIGHT = DECAY / OMEGA_DAMPED;

/** The share of the fade-in, over the first 40% of the spring. */
const OPACITY_SHARE_OF_SPRING = 0.4;

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/**
 * A node's size share `elapsedMs` into its arrival: an underdamped spring from 0 that peaks near
 * 1.12 and settles, snapped to exactly 1 at `ARRIVAL_MS`. 0 before it starts.
 */
export const arrivalScale = (elapsedMs: number): number => {
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= ARRIVAL_MS) return 1;
  const t = elapsedMs / 1000;
  return 1 - Math.exp(-DECAY * t) * (Math.cos(OMEGA_DAMPED * t) + SINE_WEIGHT * Math.sin(OMEGA_DAMPED * t));
};

/** A node's opacity share: eased in over `durationMs` (the spring's first 40% by default). */
export const arrivalOpacity = (
  elapsedMs: number,
  durationMs: number = ARRIVAL_MS * OPACITY_SHARE_OF_SPRING,
): number => {
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= durationMs) return 1;
  return easeOutCubic(elapsedMs / durationMs);
};

/**
 * How far a node has glided from its anchor toward its own place: eased out with no overshoot (a
 * position that overshoots reads as a wobble of the layout), 1 at `ARRIVAL_MS`.
 */
export const arrivalGlide = (elapsedMs: number): number => {
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= ARRIVAL_MS) return 1;
  return easeOutCubic(elapsedMs / ARRIVAL_MS);
};

/** One arriving node. */
export interface Arrival {
  readonly startMs: number;
  /** Springs and glides; when false it only fades in, over `ARRIVAL_FADE_ONLY_MS`. */
  readonly springs: boolean;
  /** The node it glides out of, already on screen or arriving earlier in its pass; null grows in place. */
  readonly anchor: string | null;
}

export interface ArrivalSpringsOptions {
  /** On unless reduced motion asks otherwise. Defaults to on in the app, off under vitest. */
  enabled?: boolean;
  /** Whether the viewer asked for reduced motion; read on every pass. */
  motionReduced?: () => boolean;
  /** The clock, in ms. Defaults to the injectable seam in `shared/lib/deterministicClock.ts`. */
  now?: () => number;
  maxSprings?: number;
}

let testDefaults: ArrivalSpringsOptions = {};

/**
 * Test-only: options every `ArrivalSprings` made from now on starts from. `null` restores them.
 * @lintignore Test seam, imported only by test files.
 */
export const __setArrivalSpringsForTest = (options: ArrivalSpringsOptions | null): void => {
  testDefaults = options ?? {};
};

const NEVER_REDUCED = () => false;

/** Which node `nodeId` (the `index`th of its pass) glides out of, or null to grow in place. */
export type ArrivalAnchorOf = (nodeId: string, index: number) => string | null;

export class ArrivalSprings {
  private readonly enabled: boolean;
  private readonly motionReduced: () => boolean;
  private readonly clock: () => number;
  private readonly maxSprings: number;
  private readonly arriving = new Map<string, Arrival>();
  private nowMs: number;

  constructor(options: ArrivalSpringsOptions = {}) {
    const resolved = { ...testDefaults, ...options };
    this.enabled = resolved.enabled ?? import.meta.env.MODE !== "test";
    this.motionReduced = resolved.motionReduced ?? NEVER_REDUCED;
    this.clock = resolved.now ?? clockNow;
    this.maxSprings = resolved.maxSprings ?? MAX_SPRING_NODES;
    this.nowMs = this.clock();
  }

  /** Whether passes arrive at all (not whether they spring: reduced motion still fades them in). */
  isOn(): boolean {
    return this.enabled;
  }

  /**
   * One projection pass brought `nodeIds` in, in this order: each starts arriving a stagger step
   * after the one before. `anchorOf` is asked only when the pass springs.
   */
  begin(nodeIds: readonly string[], anchorOf?: ArrivalAnchorOf): void {
    if (!this.enabled || nodeIds.length === 0) return;
    this.nowMs = this.clock();
    const reduced = this.motionReduced();
    const springs = !reduced && nodeIds.length <= this.maxSprings;
    const step =
      reduced || nodeIds.length < 2
        ? 0
        : Math.min(ARRIVAL_STAGGER_STEP_MS, ARRIVAL_STAGGER_MAX_MS / (nodeIds.length - 1));
    for (let index = 0; index < nodeIds.length; index += 1) {
      const nodeId = nodeIds[index];
      this.arriving.set(nodeId, {
        startMs: this.nowMs + index * step,
        springs,
        anchor: springs && anchorOf ? anchorOf(nodeId, index) : null,
      });
    }
  }

  /** Reads the clock once for this frame and lets go of every node done arriving. */
  tick(): void {
    if (this.arriving.size === 0) return;
    this.nowMs = this.clock();
    for (const [nodeId, arrival] of this.arriving) {
      const duration = arrival.springs ? ARRIVAL_MS : ARRIVAL_FADE_ONLY_MS;
      if (this.nowMs - arrival.startMs >= duration) this.arriving.delete(nodeId);
    }
  }

  /** The node's arrival, or undefined once it has arrived (or never was). One lookup a node a frame. */
  entry(nodeId: string): Arrival | undefined {
    return this.arriving.get(nodeId);
  }

  /** How long into its arrival `nodeId` is at this frame's clock; negative while it waits its turn. */
  elapsedMs(nodeId: string): number {
    const arrival = this.arriving.get(nodeId);
    return arrival ? this.nowMs - arrival.startMs : Number.NaN;
  }

  /** `elapsedMs` for an entry already looked up. */
  elapsedOf(arrival: Arrival): number {
    return this.nowMs - arrival.startMs;
  }

  isArriving(nodeId: string): boolean {
    return this.arriving.has(nodeId);
  }

  springs(nodeId: string): boolean {
    return this.arriving.get(nodeId)?.springs === true;
  }

  anchorOf(nodeId: string): string | null {
    return this.arriving.get(nodeId)?.anchor ?? null;
  }

  /** Anything still arriving (the render keeps drawing frames until nothing is). */
  hasArrivals(): boolean {
    return this.arriving.size > 0;
  }

  /** A node left the Scene before it finished arriving. */
  cancel(nodeId: string): void {
    this.arriving.delete(nodeId);
  }

  /** Ends every arrival at once (the Scene was cleared). */
  clear(): void {
    this.arriving.clear();
  }
}
