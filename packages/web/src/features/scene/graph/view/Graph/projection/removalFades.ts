import { resolveLinkKey } from "@/entities/brain/lib/forceGraph";
import type { BrainLinkAttributes } from "@/entities/brain/model/graphologyBrain";
import { EDGE_TRANSITION_DURATION_SECONDS } from "@/features/scene/graph/view/Graph/Edges/edgeConstants";
import { now as clockNow } from "@/shared/lib/deterministicClock";

/**
 * Removal fades (#75): the nodes and links one projection removal pass takes out of the Scene
 * (a Query switched off, a Dataset removed or re-read) stay drawn for a moment as ghosts and fade,
 * instead of vanishing in one frame. A ghost is purely visual: it is no longer in the projection,
 * so nothing that reads the Scene (the simulation, labels, territories, counts, picking, selection)
 * sees it. The projection registers each pass here as one batch; the render keeps the ghosts' GPU
 * slots (`NodeGpuPool.retire`) and link buffers until their time is up, then lets them go.
 *
 * Off under `prefers-reduced-motion` (removals land at once) and off under vitest unless a test
 * opts in, so tests that do not care keep seeing removals land at once.
 */

/** How long a removed node stays as a fading ghost before its GPU slot is released. */
export const REMOVAL_FADE_MS = 200;

/**
 * How long a removed link fades: the link cross-fade's own duration (the edge shader's
 * `transitionDuration`), so a ghost link reaches nothing as it is let go instead of being cut part
 * way. A link whose end was a fading node goes with that node, at `REMOVAL_FADE_MS`.
 */
export const REMOVAL_LINK_FADE_MS = EDGE_TRANSITION_DURATION_SECONDS * 1000;

/**
 * The most nodes, and links, fading at once. A removal pass that would go past either leaves at
 * once, unfaded, as before. The edge rebuild a fade starts with (and any other in its window)
 * redraws the ghost links at about 2 ms per 1,000, so 3,000 keeps that under 6 ms a rebuild; a
 * fade running out costs none. Ghost nodes cost next to nothing a frame (about 0.06 ms per
 * 1,000), but each holds a GPU slot for the fade: 2,000 keeps a Dataset re-read that swaps every id
 * well inside the 16,384-slot pool, and a pass that size nearly always brings more than 3,000 links
 * anyway. The Graphify sample (393 nodes, 515 links) fades whole; a 6,000-part model does not.
 */
export const MAX_FADING_NODES = 2_000;
export const MAX_FADING_LINKS = 3_000;

/**
 * How many frames a fading node that is back in the brain keeps its ghost's slot while the
 * projection has yet to take it in (`holdNode`). Its joins land on the next animation frame, so at
 * most one render frame comes in between; a node still out after these came back hidden and is
 * staying out, and its ghost goes like any other.
 */
export const RETURN_HOLD_FRAMES = 2;

/**
 * The fade curve: the share of its opacity a ghost keeps `elapsedMs` after it left, over a fade of
 * `durationMs`. Ease-in (1 - t²): the ghost holds for a beat, then goes, as an exit should. 1 at
 * the start, 0 at the end and after (and for a fade of no length).
 */
export const removalFadeShare = (elapsedMs: number, durationMs: number = REMOVAL_FADE_MS): number => {
  if (!(elapsedMs < durationMs)) return 0;
  if (elapsedMs <= 0) return 1;
  const t = elapsedMs / durationMs;
  return 1 - t * t;
};

/** One removal pass: its nodes and links fade together from `startMs`. */
export interface RemovalFadeBatch {
  readonly startMs: number;
  readonly nodeIds: readonly string[];
  readonly links: readonly BrainLinkAttributes[];
}

interface MutableBatch extends RemovalFadeBatch {
  /** Set once the batch's nodes are done fading (their slots go); its links may still be fading. */
  nodesDone: boolean;
  /** Set once its links are done fading. The batch leaves when both are, owning nothing. */
  linksDone: boolean;
}

export interface RemovalFadesOptions {
  /** On unless reduced motion asks otherwise. Defaults to on in the app, off under vitest. */
  enabled?: boolean;
  /** Whether the viewer asked for reduced motion; read on every pass and every frame. */
  motionReduced?: () => boolean;
  /** The clock, in ms. Defaults to the injectable seam in `shared/lib/deterministicClock.ts`. */
  now?: () => number;
  nodeFadeMs?: number;
  linkFadeMs?: number;
  maxNodes?: number;
  maxLinks?: number;
}

let testDefaults: RemovalFadesOptions = {};

/**
 * Test-only: options every `RemovalFades` made from now on starts from (a test that renders the
 * real projection opts in with `{ enabled: true }`). `null` restores the defaults.
 * @lintignore Test seam, imported only by test files.
 */
export const __setRemovalFadesForTest = (options: RemovalFadesOptions | null): void => {
  testDefaults = options ?? {};
};

const NEVER_REDUCED = () => false;

export class RemovalFades {
  /**
   * Bumps when ghosts start, or end before their time (a node back, a cleared Scene): the edge
   * buffers are rebuilt, which draws the ghost links.
   */
  version = 0;
  /**
   * Bumps when fading nodes or links run out of time. That needs no rebuild: the edge buffers let
   * go of those ghost links alone (`releaseFadedLinks`), so a fade costs the one rebuild it starts
   * with.
   */
  expiredVersion = 0;

  private readonly enabled: boolean;
  private readonly motionReduced: () => boolean;
  private readonly clock: () => number;
  private readonly nodeFadeMs: number;
  private readonly linkFadeMs: number;
  private readonly maxNodes: number;
  private readonly maxLinks: number;
  private readonly batchList: MutableBatch[] = [];
  private readonly nodeBatches = new Map<string, MutableBatch>();
  private readonly linkBatches = new Map<string, MutableBatch>();
  /** Nodes back in the brain and not yet in the projection (`holdNode`), with the frames each is held for. */
  private readonly returning = new Map<string, number>();
  private nowMs: number;

  constructor(options: RemovalFadesOptions = {}) {
    const resolved = { ...testDefaults, ...options };
    this.enabled = resolved.enabled ?? import.meta.env.MODE !== "test";
    this.motionReduced = resolved.motionReduced ?? NEVER_REDUCED;
    this.clock = resolved.now ?? clockNow;
    this.nodeFadeMs = resolved.nodeFadeMs ?? REMOVAL_FADE_MS;
    this.linkFadeMs = resolved.linkFadeMs ?? REMOVAL_LINK_FADE_MS;
    this.maxNodes = resolved.maxNodes ?? MAX_FADING_NODES;
    this.maxLinks = resolved.maxLinks ?? MAX_FADING_LINKS;
    this.nowMs = this.clock();
  }

  /** Whether a removal fades right now: fades are on and the viewer has not asked for reduced motion. */
  isOn(): boolean {
    return this.enabled && !this.motionReduced();
  }

  /**
   * One projection removal pass: `nodeIds` and `links` fade together from now. Returns whether
   * they fade; when fades are off, or the pass would take the fading set past its caps, nothing is
   * registered and everything leaves at once.
   */
  begin(nodeIds: ReadonlySet<string>, links: readonly BrainLinkAttributes[]): boolean {
    if (nodeIds.size === 0 && links.length === 0) return false;
    if (!this.isOn()) return false;
    if (this.nodeBatches.size + nodeIds.size > this.maxNodes) return false;
    if (this.linkBatches.size + links.length > this.maxLinks) return false;

    this.nowMs = this.clock();
    const batch: MutableBatch = {
      startMs: this.nowMs,
      nodeIds: [...nodeIds],
      links,
      nodesDone: nodeIds.size === 0,
      linksDone: links.length === 0,
    };
    this.batchList.push(batch);
    for (const nodeId of batch.nodeIds) {
      this.nodeBatches.set(nodeId, batch);
      // Removed again before the projection took it back in: it fades from this pass's start.
      this.returning.delete(nodeId);
    }
    for (const link of links) this.linkBatches.set(resolveLinkKey(link), batch);
    this.version += 1;
    return true;
  }

  /**
   * A fading node is back in the brain (added again, or its own `active` written). The
   * projection takes it in on its next animation frame and ends the ghost then (`cancelNode`),
   * and the render hands the node its slot back. A render frame can come first, though, and if it
   * is the fade's last, the slot would be let go: the node would join in a fresh one, at the
   * origin until the simulation places it. So the ghost is held past its fade's end, for
   * `RETURN_HOLD_FRAMES` frames or until the projection takes the node in. It fades on as it was
   * meanwhile, so a node that came back hidden just finishes. Nothing happens for a node that is
   * not fading.
   */
  holdNode(nodeId: string): void {
    if (this.nodeBatches.has(nodeId)) this.returning.set(nodeId, RETURN_HOLD_FRAMES);
  }

  /** A node back in the projection: its ghost ends at once (the render hands it its slot back). */
  cancelNode(nodeId: string): void {
    const fading = this.nodeBatches.delete(nodeId);
    if (this.returning.delete(nodeId) || fading) this.version += 1;
  }

  /**
   * Reads the clock once for this frame and lets go of every node and every link whose fade is
   * over, each at its own fade's length. Reduced motion switched on mid-fade ends every fade at
   * once.
   */
  tick(): void {
    if (this.batchList.length === 0 && this.returning.size === 0) return;
    if (this.motionReduced()) {
      this.clear();
      return;
    }
    this.nowMs = this.clock();
    let kept = 0;
    let expired = false;
    // A held node's frames run down; once out, it is let go unless it is still fading.
    for (const [nodeId, frames] of this.returning) {
      if (frames > 0) {
        this.returning.set(nodeId, frames - 1);
        continue;
      }
      this.returning.delete(nodeId);
      if (!this.nodeBatches.has(nodeId)) expired = true;
    }
    for (let index = 0; index < this.batchList.length; index += 1) {
      const batch = this.batchList[index];
      const elapsed = this.nowMs - batch.startMs;
      if (!batch.nodesDone && elapsed >= this.nodeFadeMs) {
        batch.nodesDone = true;
        for (const nodeId of batch.nodeIds) {
          if (this.nodeBatches.get(nodeId) !== batch) continue;
          this.nodeBatches.delete(nodeId);
          // A held node's slot stays for now (`holdNode`).
          if (!this.returning.has(nodeId)) expired = true;
        }
      }
      if (!batch.linksDone && elapsed >= this.linkFadeMs) {
        batch.linksDone = true;
        for (const link of batch.links) {
          const key = resolveLinkKey(link);
          if (this.linkBatches.get(key) !== batch) continue;
          this.linkBatches.delete(key);
          expired = true;
        }
      }
      // A batch leaves once both fades are over, so it never leaves owning a node or a link:
      // dropped at the link fade's end with its nodes still fading (a link fade shorter than the
      // node fade), they would read as fading for good and their ghost slots never be let go.
      if (batch.nodesDone && batch.linksDone) continue;
      this.batchList[kept] = batch;
      kept += 1;
    }
    this.batchList.length = kept;
    if (expired) this.expiredVersion += 1;
  }

  /**
   * Whether `nodeId` is a fading ghost, or one held for a node on its way back (`holdNode`): the
   * render keeps its slot. An arrow, so the render passes it without a closure.
   */
  readonly isFadingNode = (nodeId: string): boolean =>
    this.nodeBatches.has(nodeId) || this.returning.has(nodeId);

  isFadingLink(linkKey: string): boolean {
    return this.linkBatches.has(linkKey);
  }

  /** Anything still fading or held (the render keeps drawing frames until nothing is). */
  hasFades(): boolean {
    return this.batchList.length > 0 || this.returning.size > 0;
  }

  hasFadingLinks(): boolean {
    return this.linkBatches.size > 0;
  }

  /** The live batches, oldest first. */
  get batches(): readonly RemovalFadeBatch[] {
    return this.batchList;
  }

  /** Whether `batch` still owns `nodeId` (a return cancels it; a later pass takes it over). */
  ownsNode(batch: RemovalFadeBatch, nodeId: string): boolean {
    return this.nodeBatches.get(nodeId) === batch;
  }

  ownsLink(batch: RemovalFadeBatch, linkKey: string): boolean {
    return this.linkBatches.get(linkKey) === batch;
  }

  /** The share of their opacity `batch`'s ghosts keep at this frame's clock. */
  nodeShare(batch: RemovalFadeBatch): number {
    return removalFadeShare(this.nowMs - batch.startMs, this.nodeFadeMs);
  }

  /** How long before this frame's clock `batch` left, in ms. */
  elapsedMs(batch: RemovalFadeBatch): number {
    return this.nowMs - batch.startMs;
  }

  /** Ends every fade at once (the Scene was cleared, or reduced motion switched on). */
  clear(): void {
    if (
      this.batchList.length === 0 &&
      this.nodeBatches.size === 0 &&
      this.linkBatches.size === 0 &&
      this.returning.size === 0
    ) {
      return;
    }
    this.batchList.length = 0;
    this.nodeBatches.clear();
    this.linkBatches.clear();
    this.returning.clear();
    this.version += 1;
  }
}
