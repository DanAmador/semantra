import { applyGroupingToLive } from "@/entities/query/command/groupingCommands";
import { compoundResultNodeIds } from "@/entities/query/lib/compoundResultNodeIds";
import { isGroupingQuery } from "@/entities/query/model/liveGrouping";
import { statusHasError, type NamedQuery } from "@/entities/query/model/namedQuery";
import {
  sequenceUniverse,
  type BlockLayout,
  type QueryBlock,
  type QuerySequence,
} from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { claimFrameRequest, withBlockFramingOwnership } from "@/features/scene/camera/resultFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { retryNamedQuery } from "@/features/scene/query-explorer/restoreScene";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { useLabelStore } from "@/shared/store/labelStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

export interface BlockReconcileResult {
  index: number;
  /** A newer `goToBlock` started, so this run abandoned partway. */
  superseded: boolean;
  /** Handles the block wanted that no longer exist in the workspace. */
  missingHandles: string[];
  /** Handles that failed to materialize. The block renders as partially failed. */
  failedHandles: string[];
}

/**
 * Supersede guard. Scrubbing fast means a newer `goToBlock` can start while an
 * older one is still awaiting a fetch; the older run checks the token and
 * abandons. Mirrors the `editControllers` pattern in `restoreScene.ts:36`.
 *
 * A module-level `let` here is NOT the pattern spec §8 bans. That ban is about
 * state leaking into `serializeWorkspace` on the 5-second autosave. A token is
 * never serialized.
 */
let currentToken = 0;

/** Test-only: reset the supersede token between cases. */
export const __resetPlayerTokenForTest = (): void => {
  currentToken = 0;
};

/**
 * Frames the union of `handles`' own result node ids (task 09, F07: "blocks
 * land under panels"). Derived fresh from the live query set every time —
 * nothing here is persisted, consistent with the queries-first ruling that
 * already keeps camera pose out of `WorkspaceDocV1`. Reuses
 * `compoundResultNodeIds` (the registry panel's own "what nodes does this
 * query own" answer) rather than re-deriving the compound/expand-leaf nuance.
 *
 * Goes through `claimFrameRequest` (the single shared framing-owner slot in
 * `resultFraming.ts`, fix round 1 finding 4) rather than a private
 * cancel-then-set `let` here: the per-commit hook's own re-enable-triggered
 * commits share that exact same slot, which is what stops a block's own
 * union frame from being overridden by a stray partial one moments later.
 */
const scheduleBlockFraming = (handles: Iterable<string>): void => {
  const { byHandle, status } = useNamedQueryStore.getState();
  const ids = new Set<string>();
  for (const handle of handles) {
    const query = byHandle(handle);
    if (!query) continue;
    for (const id of compoundResultNodeIds(query, status)) ids.add(id);
  }
  if (ids.size === 0) return;
  claimFrameRequest([...ids]);
};

/** `enabled` is undefined on a fresh query and means ON. */
const isEnabled = (query: { enabled?: boolean }): boolean => query.enabled !== false;

/**
 * Does this query have a cached payload `setStructuralEnabled` can respawn from?
 *
 * A compound's children materialize under their OWN handles, never the parent's,
 * and `respawn` reads the children (`structuralQueryControls.ts:53-63`). Testing
 * the parent's own `materializations` would report every healthy compound as
 * uncached and force a needless refetch.
 */
const hasCachedPayload = (query: NamedQuery): boolean => {
  const { status } = useNamedQueryStore.getState();
  if (query.producer.kind === "compound") {
    return query.producer.children.some(
      (child) => (status[child.handle]?.materializations?.length ?? 0) > 0,
    );
  }
  return (status[query.handle]?.materializations?.length ?? 0) > 0;
};

/**
 * Turn a handle on, picking the lever that will actually fetch.
 *
 * `setStatus` REPLACES the status object rather than merging
 * (`namedQueryStore.ts:194-217`), so a status stamped `error` by `dispatchQuery`
 * has no `materializations` at all. Calling `setStructuralEnabled(id, true)` on it
 * takes the status-present branch, respawns over an empty array, and never
 * fetches. Naive retry is a silent no-op, which is why the recovery path exists.
 */
const enableHandle = async (query: NamedQuery): Promise<void> => {
  const status = useNamedQueryStore.getState().status[query.handle];
  const isFetchable =
    query.producer.kind === "remote" || query.producer.kind === "compound";

  if (isFetchable && (statusHasError(status) || !hasCachedPayload(query))) {
    await retryNamedQuery(query.id);
    return;
  }
  await setStructuralEnabled(query.id, true);
};

/**
 * The presets a block may switch to. Checked at run time too, because a block can come from a
 * shared document, and `applyPreset` would accept any built-in id, the dev-only Draft included.
 */
const BLOCK_LAYOUTS: ReadonlySet<string> = new Set<BlockLayout>(["force", "tree", "cluster", "radial"]);

/**
 * Applied on entry. An ABSENT field is left alone, never reset to a default.
 *
 * Runs after the grow loop, so a block that switches to Tree has the live Group by set already:
 * entering Tree with no arranging line would mint one (`ensureTreeArrangeGrouping`), a query
 * the block never declared.
 */
const applyBlockView = (view: QueryBlock["view"]): void => {
  if (!view) return;
  if (view.layout !== undefined && BLOCK_LAYOUTS.has(view.layout)) {
    useSimulationStore.getState().applyPreset(view.layout);
  }
  if (view.dimensionality !== undefined) {
    useSimulationConfigStore.getState().setDimensionality(view.dimensionality);
  }
  if (view.showEdgeLabelsOnHover !== undefined) {
    useLabelStore.getState().setShowEdgeLabelsOnHover(view.showEdgeLabelsOnHover);
  }
};

/**
 * Reconcile the scene to the state block `index` declares.
 *
 * Scoped strictly to the sequence's universe: a query the visitor authored outside
 * the sequence is never touched. Shrinks before it grows so peak node count stays
 * bounded when jumping between large blocks.
 *
 * Wrapped in `withBlockFramingOwnership` (fix round 1, finding 4) for the
 * FULL duration of the reconcile, not just the final `scheduleBlockFraming`
 * call: the shrink/grow loop's own `setStructuralEnabled` calls register
 * producer results on the same seam `useAutoFrameOnResult` listens on, and
 * without this the per-commit hook would accumulate those and fire a
 * competing, partial frame moments after this block's own union frame.
 */
export const goToBlock = async (
  sequence: QuerySequence,
  index: number,
  options: { flight?: boolean } = {},
): Promise<BlockReconcileResult> =>
  withBlockFramingOwnership(() => reconcileBlock(sequence, index, options.flight !== false));

const reconcileBlock = async (
  sequence: QuerySequence,
  index: number,
  flight: boolean,
): Promise<BlockReconcileResult> => {
  const result: BlockReconcileResult = {
    index,
    superseded: false,
    missingHandles: [],
    failedHandles: [],
  };

  // The block-existence guard must run BEFORE the token mint: an out-of-range
  // index should never claim the supersede token. If it did, it would supersede
  // a legitimate in-flight run and then return early doing nothing, leaving the
  // scene half-reconciled with no run left to finish it.
  const block = sequence.blocks[index];
  if (!block) return result;

  const token = ++currentToken;

  const target = new Set(block.enables);
  const universe = sequenceUniverse(sequence);
  const queryFor = (handle: string): NamedQuery | undefined =>
    useNamedQueryStore.getState().byHandle(handle);

  const superseded = (): boolean => {
    if (token === currentToken) return false;
    result.superseded = true;
    return true;
  };

  // Shrink first.
  for (const handle of universe) {
    if (target.has(handle)) continue;
    const query = queryFor(handle);
    // A handle with no query is skipped, not thrown: a sequence authored against a
    // workspace that later dropped a query degrades to a smaller block rather than
    // breaking the timeline.
    if (!query || !isEnabled(query)) continue;
    // A Block never turns the Group by off (R24, CR8): a Block that does not name a Grouping
    // leaves it, and a Grouping line is never a thing to shrink.
    if (isGroupingQuery(query)) continue;
    await setStructuralEnabled(query.id, false);
    if (superseded()) return result;
  }

  // Then grow.
  for (const handle of universe) {
    if (!target.has(handle)) continue;
    if (superseded()) return result;

    const query = queryFor(handle);
    if (!query) {
      result.missingHandles.push(handle);
      continue;
    }

    // A Grouping line the Block enables is the Group by the Block remembers: the live Group by
    // takes it, whatever the copy's own state (it never draws). Not switched on, not a failure.
    if (isGroupingQuery(query)) {
      applyGroupingToLive(query);
      continue;
    }

    const before = useNamedQueryStore.getState().status[query.handle];
    // Already on and healthy: skip. `setStructuralEnabled` re-respawns
    // unconditionally, so this guard is what keeps a re-entry cheap.
    if (isEnabled(query) && !statusHasError(before)) continue;

    await enableHandle(query);
    if (superseded()) return result;

    // Status is re-read after every enable. `setStructuralEnabled` routes failures
    // through `dispatchQuery`, which swallows every error and resolves normally
    // (`restoreScene.ts:103-110`), so an awaited call that succeeds proves nothing.
    // The check is `statusHasError`, NOT `status.state === "error"`: `setStatus`
    // strips the lifecycle `state` and `NamedQueryStatus` has no such field.
    if (statusHasError(useNamedQueryStore.getState().status[query.handle])) {
      result.failedHandles.push(handle);
    }
  }

  if (superseded()) return result;
  applyBlockView(block.view);
  // `flight: false` (Play under reduced motion): the step still changes, the camera stays put.
  if (flight) scheduleBlockFraming(target);
  return result;
};
