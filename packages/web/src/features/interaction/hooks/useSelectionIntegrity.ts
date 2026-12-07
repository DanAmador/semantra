import type { StructuralChangePayload } from "@/entities/brain/store/graphEventDispatcher";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

/**
 * A node is pruned from the selection only once it is genuinely DROPPED from
 * the graph — not merely painted inactive. Fix round 2 (controller ruling,
 * superseding the round-1 grace-window timer): a fixed wall-clock window
 * cannot bound how long a node may stay legitimately inactive — a timeline
 * Block a query hasn't fetched yet can take seconds to ~30s live
 * (`goToBlock` -> `enableHandle` -> `retryNamedQuery` -> `dispatchQuery`), far
 * longer than any reasonable timer, and a shorter window just reopens the
 * "act on a hidden node" race for its own duration. So: hidden, out-of-Block
 * and awaiting-a-fetch nodes all stay in `selectionStore.nodes` indefinitely;
 * only `nodeDropped`/`cleared` (the node no longer exists at all — an undo
 * that removes the query, a removed query, a dataset detach) prunes, and
 * that can happen the instant it's known, synchronously.
 *
 * Consequence: `selectionStore.nodes` can hold an id with nothing on screen
 * to act on right now. Every consumer that ACTS on the selection (not just
 * renders its highlight) must instead read
 * `features/interaction/state/selectedIds.ts`'s `getActiveSelectedIds` /
 * `useActiveSelectedIds`, which additionally filters by "is this node active
 * in the graph right now" — see the lane K report for the full list this
 * round switched over.
 */
const isDropSignal = (payload: StructuralChangePayload): boolean =>
  payload.type === "nodeDropped" || payload.type === "cleared";

/**
 * K1: keeps `selectionStore` honest about what still EXISTS in the graph. A
 * node leaves the graph entirely by more than one route (an undo that
 * removes the query that added it, the query being removed outright, a
 * dataset detach) and every route already ends in the same structural signal
 * derivation's own consumers use (S4's `useInspectedNodeDetails`: a
 * graph-revision bump via `useGraphEvents({ structuralChange })`). This hook
 * reacts to that same signal and prunes `selectionStore` at its one source,
 * `pruneMissingNodes`, instead of teaching every exit route (an undo, a
 * delete, ...) its own cleanup. Merely-inactive nodes (Hide, out of the
 * current Block, awaiting a fetch) are deliberately left alone here — see the
 * module doc above.
 *
 * `inspectedNodeId` is cleared by the same predicate: only once its node is
 * dropped, never merely because it went inactive. S4's
 * `useInspectedNodeDetails` (a scene file, not this lane's) already hides the
 * inspector for a selected-but-inactive node on its own, so nothing further
 * is needed here for that.
 *
 * Mounted once from `CanvasContextMenu` (`features/interaction/ui/
 * CanvasContextMenu/CanvasContextMenu.tsx`), which is already rendered
 * unconditionally for the lifetime of the scene canvas — the same
 * always-mounted-bystander pattern `useHoveredNodeIntegrity` uses.
 */
export const useSelectionIntegrity = (): void => {
  useGraphEvents({
    structuralChange: (payload) => {
      if (!isDropSignal(payload)) return;

      const graph = useGraphStore.getState().brain.graph;
      useSelectionStore.getState().pruneMissingNodes((nodeId) => graph.hasNode(nodeId));
    },
  });
};
