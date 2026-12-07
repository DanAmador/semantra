/**
 * The "Arrange sinks" command, hoisted out of `SemanticSinkEditor` so the component
 * only owns the `arranging` UI state and orchestrates. See `arrangeSinks.ts` for
 * the pure geometry relaxation this drives.
 */
import {
  describeOverlap,
  sinkOverlapMatrix,
} from "@/entities/query/lib/embedding/sinkOverlap";
import { assembleSinkOverlapInputs } from "@/entities/query/lib/embedding/sinkOverlapAssembly";
import { influenceBySink } from "@/entities/query/lib/semanticQueryResults";
import {
  ensureEntityVectors,
} from "@/entities/query/lib/wikidataVectorClient";
import type { SemanticQueryResultEntry } from "@/entities/query/model/semanticQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  resolveSemanticShellRadiusMapping,
  resolveSemanticShellSinkRadius,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { arrangeSinks } from "@/features/scene/ui/arrangeSinks";
import { patchSemanticSink } from "@/features/scene/ui/semanticSinkInteractions";
import { SEMANTIC_SINK_SPEC_ID } from "@/features/scene/ui/semanticSinkModel";
import { useSimulationConfigStore } from "@/shared/store";

/**
 * Counts sinks with at least one influenced (score > 0) member node. Drives the
 * "Arrange sinks" button's visibility gate, kept separate from the sink-count
 * guard inside {@link runArrangeSinks}, which reads live spec sinks instead.
 */
export const countSinksWithMembers = (
  entries: Record<string, SemanticQueryResultEntry>,
): number => {
  let count = 0;
  for (const nodeMap of influenceBySink(entries).values()) {
    for (const value of nodeMap.values()) {
      if (value > 0) {
        count += 1;
        break;
      }
    }
  }
  return count;
};

/**
 * "Arrange sinks", an explicit action only, never continuous. Places sinks by
 * embedding-space overlap so aligned sets form a lens and orthogonal sets stand
 * apart; positions write through the single sink-writer (patchSemanticSink).
 */
export const runArrangeSinks = async (
  setArranging: (arranging: boolean) => void,
): Promise<void> => {
  const spec = useSimulationConfigStore
    .getState()
    .getForceSpecById(SEMANTIC_SINK_SPEC_ID);
  const params = (spec?.params ?? {}) as SemanticShellFieldParams;
  const specSinks = params.sinks ?? [];
  if (specSinks.length < 2) return;

  setArranging(true);
  try {
    const mapping = resolveSemanticShellRadiusMapping(params.mapping);
    const layoutNodes = specSinks.map((s) => ({
      id: s.id,
      position: { x: s.position.x, y: s.position.y, z: s.position.z },
      radius: resolveSemanticShellSinkRadius(s, mapping).radius,
    }));

    const entries = useSemanticQueryResultStore.getState().entries;
    const influence = influenceBySink(entries);
    const memberIds = new Set<string>();
    for (const nodeMap of influence.values()) {
      for (const [nodeId, value] of nodeMap) {
        if (value > 0) memberIds.add(nodeId);
      }
    }
    if (memberIds.size === 0) return;

    // Scene node ids are `<sourceId>:<entityId>` (e.g. "…uuid…:Q30"); the vector
    // store is keyed by bare entity id, so strip the source prefix before resolving.
    const entityIdOf = (nodeId: string) => {
      const idx = nodeId.indexOf(":");
      return idx >= 0 ? nodeId.slice(idx + 1) : nodeId;
    };
    const vectorMap = await ensureEntityVectors({
      ids: [...memberIds].map(entityIdOf),
    });
    const inputs = assembleSinkOverlapInputs(influence, (id) =>
      vectorMap.get(entityIdOf(id)),
    );
    const matrix = sinkOverlapMatrix(inputs);
    if (import.meta.env.DEV) {
      for (const line of describeOverlap(matrix)) {
        console.debug("[arrangeSinks]", line);
      }
    }
    // An active projection frame keeps arranged centers on-plane (see arrangeSinks.ts).
    const projectionFrame = useSimulationConfigStore.getState().projectionFrame;
    const arranged = arrangeSinks(layoutNodes, matrix, undefined, {
      frame: projectionFrame
        ? {
            normal: planeNormalFromQuaternion(projectionFrame.quaternion),
            origin: projectionFrame.origin,
          }
        : null,
    });
    for (const s of specSinks) {
      const pos = arranged.get(s.id);
      if (pos) patchSemanticSink(s.id, { position: pos });
    }
  } finally {
    setArranging(false);
  }
};
