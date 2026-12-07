import type { TourGateKey } from "@/entities/query/model/querySequence";
import type { TourSnapshot } from "./tourSnapshot";

/**
 * One pure predicate per gate.
 *
 * Every predicate is deliberately OPERATION-AGNOSTIC. The previous design gated
 * beat 3 on an `expand` query reaching done, but right-click Expand mints
 * `{kind:"lookup"}` (`wikidataConnector/nodeActions.ts:87`), so the gate could
 * never fire and Next stayed dead. Counting material against a step-start
 * baseline fires whichever route the visitor takes.
 *
 * The beat's own reconcile switches tour queries on and off (the arc grows and
 * prunes), and neither counting gate may credit the visitor with that:
 * - `material-added` counts only queries OUTSIDE the sequence's universe (the
 *   visitor's own), which the reconcile cannot move. So it needs no settle, and
 *   an Expand made while the beat is still loading counts.
 * - `query-toggled` counts switched-off queries, which the reconcile DOES move,
 *   so its baseline is sampled when the beat settles and it waits for that.
 *
 * `query-toggled` fires on a change in EITHER direction: a beat can open with a
 * query already switched off, and turning that one back on is a toggle too.
 */
const PREDICATES: Record<TourGateKey, (s: TourSnapshot) => boolean> = {
  "block-settled": (s) => s.blockSettled,
  "edge-hovered": (s) => s.hoveredEdgeCount > 0,
  "material-added": (s) => s.structuralQueryCount > s.structuralQueryCountAtStepStart,
  "query-toggled": (s) =>
    s.blockSettled && s.disabledQueryCount !== s.disabledQueryCountAtStepStart,
  "palette-opened": (s) => s.paletteOpen,
  // Visible-and-selected is true on entry whenever a node was already selected (beats 1 to 4 invite
  // clicking the Scene, and the runner opens the Inspector itself). So it also needs a selection made
  // or changed since the step began.
  "node-inspected": (s) =>
    s.inspectorOpen &&
    s.selectionKeyAtStepStart !== undefined &&
    s.selectionKey !== s.selectionKeyAtStepStart,
};

/**
 * An unknown key is satisfied. Blocks can come from a shared document written by a newer build,
 * and `workspaceDoc.ts` promises that a gate this build does not know means free advance.
 */
export const isGateSatisfied = (gate: TourGateKey, snapshot: TourSnapshot): boolean => {
  const predicate = PREDICATES[gate] as ((s: TourSnapshot) => boolean) | undefined;
  return predicate === undefined || predicate(snapshot);
};

/**
 * Latch a gate on and keep it on for the life of the step.
 *
 * This is the fix for the second gate blocker. `hoveredEdgeKeys` empties on
 * mouse-out, so an unlatched hover gate disabled Next again the moment the
 * pointer left the edge and started travelling toward the button. A gate is a
 * statement about what the visitor HAS DONE, not about what is true this frame.
 */
export const nextLatch = (
  latched: boolean,
  gate: TourGateKey | undefined,
  snapshot: TourSnapshot,
): boolean => {
  if (gate === undefined) return true;
  if (latched) return true;
  return isGateSatisfied(gate, snapshot);
};
