/**
 * A flat, plain-object view of everything the gates read. Flat by design: the
 * predicates stay testable with object literals, no store mounting and no React.
 */
export interface TourSnapshot {
  hoveredEdgeCount: number;
  /**
   * Enabled, user-authored, structural queries right now, OUTSIDE the active
   * sequence's universe: the visitor's own, never the tour's.
   */
  structuralQueryCount: number;
  /** The same count, sampled when the current step was entered. */
  structuralQueryCountAtStepStart: number;
  /** Serializable structural queries currently switched OFF. */
  disabledQueryCount: number;
  disabledQueryCountAtStepStart: number;
  paletteOpen: boolean;
  /** The Inspector is visible and a node is selected. */
  inspectorOpen: boolean;
  /** Which nodes are selected right now ({@link selectionKey}). */
  selectionKey: string;
  /**
   * The same, sampled when the current step was entered. `undefined` until it is: a step whose baseline
   * has not been sampled yet cannot credit the visitor with a selection that was already there.
   */
  selectionKeyAtStepStart: string | undefined;
  /** The step's `goToBlock` reconcile has finished. */
  blockSettled: boolean;
}
