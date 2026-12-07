import type { TourSnapshot } from "./model/tourSnapshot";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { isSerializableQuery, isUserQuery, queryRole } from "@/entities/query/model/queryOrigin";
import { capturableHandles, type CapturableQuery } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { usePanelVisible } from "@/features/scene/dock/panelCommands";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";

/** Sampled when a step is entered, so gates compare against a fixed origin. */
export interface StepBaseline {
  structural: number;
  disabled: number;
  settled: boolean;
  /** {@link selectionKey} at step entry. Absent until sampled; the `node-inspected` gate waits for it. */
  selection?: string;
}

/** An order-free identity for a selection, so "made or changed" is a string compare. */
export const selectionKey = (nodes: ReadonlySet<string>): string => [...nodes].sort().join("\u0000");

/**
 * Serializable, user-authored, STRUCTURAL queries currently switched off.
 *
 * Exported because the runner samples the step baseline with it too. The gate
 * compares `disabledQueryCount > disabledQueryCountAtStepStart`, so the live
 * count and the baseline MUST come from one implementation. When the runner
 * counted every disabled row instead, the baseline was a superset of the live
 * count, and a single disabled non-structural row (a `kind-hide:` or
 * `selection:` machinery query) made the gate permanently unsatisfiable: Next
 * stayed dead for the rest of the beat no matter what the visitor toggled.
 *
 * The population of {@link capturableHandles} with `enabled` flipped, plus the
 * Grouping lines that capture leaves out (a Block names the live Group by's copy
 * on its own). The tour's own lines arrive switched off and sit in both the
 * baseline and the live count, so they never move the gate; a line the visitor
 * switches off in Scene Queries does.
 */
export const disabledStructuralCount = (queries: readonly CapturableQuery[]): number =>
  queries.filter(
    (q) =>
      isSerializableQuery(q) &&
      isUserQuery(q) &&
      queryRole(q) === "structural" &&
      q.enabled === false,
  ).length;

/**
 * Enabled, serializable, user-authored, structural queries OUTSIDE `universe`
 * (the active sequence's handles): the visitor's own material.
 *
 * Exported for the same reason as {@link disabledStructuralCount}: the runner
 * samples the step baseline with it, and the baseline and the live count must
 * come from one implementation. Excluding the universe is what keeps a beat's
 * own reconcile (which switches tour queries on and off) from moving the count.
 */
export const visitorQueryCount = (
  queries: readonly CapturableQuery[],
  universe: ReadonlySet<string>,
): number => capturableHandles(queries).filter((handle) => !universe.has(handle)).length;

const NO_UNIVERSE: ReadonlySet<string> = new Set();

/**
 * The ONLY file in `features/tour` that subscribes to other slices' stores.
 * Everything downstream (gates, player, runner) reads a plain snapshot, which
 * is what keeps them pure and cheap to test.
 */
export const useTourSnapshot = (
  baseline: StepBaseline,
  universe: ReadonlySet<string> = NO_UNIVERSE,
): TourSnapshot => {
  const hoveredEdgeKeys = useHoverStore((s) => s.hoveredEdgeKeys);
  // The command palette's centred pop-up (Cmd-K, `/`, the toolbar's button).
  const paletteOpen = useCommandPaletteStore((s) => s.isOpen);
  // "The Inspector is showing a node": visible AND something selected. In Explore the Inspector is
  // open from the start, so open alone would pass the gate at once (spec §11). Both hooks run
  // unconditionally, then combine (`&&` inline would call the second conditionally).
  const inspectorVisible = usePanelVisible(INSPECTOR_PANEL_ID);
  const selectedNodes = useSelectionStore((s) => s.nodes);
  const inspectorOpen = inspectorVisible && selectedNodes.size > 0;
  const queries = useNamedQueryStore((s) => s.queries);

  // Same filter `captureBlock` uses, so "material added" means exactly what a
  // block would record, minus the tour's own queries. Shared with the runner's
  // baseline sample. See `visitorQueryCount`.
  const structuralQueryCount = visitorQueryCount(queries, universe);

  // Shared with the runner's baseline sample. See `disabledStructuralCount`.
  const disabledQueryCount = disabledStructuralCount(queries);

  return {
    hoveredEdgeCount: hoveredEdgeKeys.size,
    structuralQueryCount,
    structuralQueryCountAtStepStart: baseline.structural,
    disabledQueryCount,
    disabledQueryCountAtStepStart: baseline.disabled,
    paletteOpen,
    inspectorOpen,
    selectionKey: selectionKey(selectedNodes),
    selectionKeyAtStepStart: baseline.selection,
    blockSettled: baseline.settled,
  };
};
