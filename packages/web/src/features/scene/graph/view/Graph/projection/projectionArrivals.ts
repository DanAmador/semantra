import type { GraphProjectionContext } from "./projectionTypes";

/**
 * Hands one projection pass's newly joined nodes to the arrivals (`arrivalSprings.ts`), in the
 * order they joined. Each glides out of a neighbour: one already in the Scene before this pass
 * first, else one that joined earlier in the pass (so a whole Dataset unfolds out of itself), else
 * none and it grows in place. Neighbours are only looked up for a pass that springs.
 *
 * `joined` holds only nodes that arrive: a node back while its removal ghost fades shows at once
 * (the pass leaves it out, `startsArriving`).
 */
export const beginArrivals = (
  { brain, projectionRef, arrivals }: Pick<GraphProjectionContext, "brain" | "projectionRef" | "arrivals">,
  joined: readonly string[],
): void => {
  if (!arrivals?.isOn() || joined.length === 0) return;
  let passIndex: Map<string, number> | null = null;
  let inScene: Set<string> | null = null;
  arrivals.begin(joined, (nodeId, index) => {
    passIndex ??= new Map(joined.map((id, at) => [id, at]));
    inScene ??= new Set(projectionRef.current.nodes.map((node) => String(node.id)));
    let earlier: string | null = null;
    for (const neighbourId of brain.graph.neighbors(nodeId)) {
      // A hidden node stays in the projection (a bulk hide only fades it), so it is no anchor.
      if (!inScene.has(neighbourId) || brain.graph.getNodeAttribute(neighbourId, "active") === false) continue;
      const at = passIndex.get(neighbourId);
      if (at === undefined) return neighbourId;
      if (earlier === null && at < index) earlier = neighbourId;
    }
    return earlier;
  });
};

/**
 * The nodes the brain holds hidden (`active: false`), as last read. A bulk hide (a Timeline step's
 * hide Query, written by the derivation in one `updateEachNode` pass) leaves its nodes in the
 * projection, only faded, so showing them again is no join: this is how such a node is still
 * seen to arrive. Per-node writes keep it current (`note`) since their own pass handles the join.
 */
export class HiddenNodes {
  private hidden = new Set<string>();

  /** Reads every node once; returns those hidden at the last read and shown now, in brain order. */
  sync(brain: GraphProjectionContext["brain"]): string[] {
    const shown: string[] = [];
    const next = new Set<string>();
    brain.graph.forEachNode((nodeId, attributes) => {
      if (attributes.active === false) next.add(nodeId);
      else if (this.hidden.has(nodeId)) shown.push(nodeId);
    });
    this.hidden = next;
    return shown;
  }

  note(nodeId: string, active: boolean): void {
    if (active) this.hidden.delete(nodeId);
    else this.hidden.add(nodeId);
  }

  clear(): void {
    this.hidden.clear();
  }
}

/**
 * A bulk write showed `shown` again: those still in the projection (never taken out) arrive. One
 * the projection lacks joins in the structural reconcile this write schedules, and arrives there.
 */
export const beginShownArrivals = (
  context: Pick<GraphProjectionContext, "brain" | "projectionRef" | "arrivals">,
  shown: readonly string[],
): void => {
  if (shown.length === 0) return;
  const inProjection = new Set(context.projectionRef.current.nodes.map((node) => String(node.id)));
  beginArrivals(context, shown.filter((nodeId) => inProjection.has(nodeId)));
};

/**
 * Whether a node joining the projection arrives: not when it is back while its removal ghost
 * still fades, which ends the ghost and shows it at once (#75). Read before the ghost is cancelled.
 */
export const startsArriving = ({ removalFades }: Pick<GraphProjectionContext, "removalFades">, nodeId: string): boolean =>
  removalFades?.isFadingNode(nodeId) !== true;
