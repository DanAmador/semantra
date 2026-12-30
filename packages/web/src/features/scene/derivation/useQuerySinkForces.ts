import { useEffect } from "react";

import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { queryHandleSet, queryMapById } from "@/entities/query/lib/queryHelpers";
import {
  selectActionBindings,
  useActionBindings,
} from "@/entities/query/model/actionBindingSelectors";
import {
  slugifyHandle,
  uniqueHandle,
} from "@/entities/query/model/namedQuery";
import { isSinkProducer } from "@/entities/query/model/queryProducerGuards";
import {
  DEFAULT_SINK_LIMIT,
  DEFAULT_SINK_THRESHOLD01,
  readDatasetAnchorSinkId,
} from "@/entities/query/model/semanticQuery";
import {
  SINK_QUERY_ID_PREFIX,
  semanticSinkQueryResultId,
} from "@/entities/query/model/sinkResultId";
import type { ActionBinding } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { SEMANTIC_SINK_SPEC_ID } from "@/features/scene/ui/semanticSinkModel";
import { sinkNames } from "@/shared/lib/sinkNames";
import {
  resolveSemanticSinkColor,
  resolveRadius01,
  toSemanticSinkColorHex,
} from "@/shared/lib/sinks";
import { useSimulationConfigStore } from "@/shared/store";

// Re-exported for existing consumers (`useQueryRegistry`, `semanticSinkInteractions`).
// The single source of truth now lives in the pure `sinkResultId` module.
export { SINK_QUERY_ID_PREFIX, semanticSinkQueryResultId };

/**
 * Pure mapping from an attract binding's params to `shell.radius01`: prefers
 * `params.shell.radius01`, falls back to flat `params.radius`, then 0.08.
 * `??` is load-bearing — an explicit `radius01: 0` must survive.
 */
export const resolveSinkShellFromBindingParams = (
  params: ActionBinding["params"] | undefined
): { radius01: number } => ({
  radius01: params?.shell?.radius01 ?? params?.radius ?? 0.08,
});

export const useQuerySinkForces = () => {
  const bindings = useActionBindings().filter((b) => b.action === "attract");
  const queries = useNamedQueryStore((s) => s.queries);

  // One-time migration: import existing sinks from simulation store into the
  // query store. Legacy sinks may still carry strength01/shell.kp01/kd01 keys;
  // read them via this local legacy-shaped cast (otherwise ignored).
  useEffect(() => {
    interface LegacySemanticSink {
      id: string;
      handle?: string;
      queryText?: string;
      threshold01?: number;
      color?: number | string;
      position?: { x: number; y: number; z: number };
      shell?: { radius01?: number; kp01?: number; kd01?: number };
    }

    const simStore = useSimulationConfigStore.getState();
    const spec = simStore.getForceSpecById(SEMANTIC_SINK_SPEC_ID);
    const params = (spec?.params ?? {}) as SemanticShellFieldParams;
    const initialSinks = (params.sinks ?? []) as unknown as LegacySemanticSink[];
    if (initialSinks.length === 0) return;

    const namedStore = useNamedQueryStore.getState();
    const existingBindings = selectActionBindings(namedStore.queries);

    for (const sink of initialSinks) {
      const hasBinding = existingBindings.some(
        (b) => b.queryId === sink.id && b.action === "attract"
      );
      if (!hasBinding) {
        const handle = sink.handle || uniqueHandle(
          slugifyHandle(sink.queryText || sinkNames().one),
          queryHandleSet(namedStore.queries)
        );
        namedStore.upsert({
          id: sink.id,
          handle,
          label: sink.queryText || sinkNames().unnamed,
          producer: {
            kind: "sink",
            text: sink.queryText ?? "",
            threshold01: sink.threshold01 ?? DEFAULT_SINK_THRESHOLD01,
            limit: DEFAULT_SINK_LIMIT,
            scope: "attached-scene",
          },
        });

        upsertQueryAction({
          queryId: sink.id,
          action: "attract",
          enabled: true,
          origin: "user",
          params: {
            color: typeof sink.color === "number" ? toSemanticSinkColorHex(sink.color) : String(sink.color || ""),
            radius: resolveRadius01({ shell: sink.shell }),
            position: sink.position,
            shell: sink.shell,
          },
        });
      }
    }
  }, []);

  // Sync bindings to useSimulationConfigStore forceSpecs
  useEffect(() => {
    const queryMap = queryMapById(queries);
    // The sinks of a "Group by meaning" go with it when it is off; one placed by hand stays where it stands.
    const standing = bindings.filter((b) => b.enabled || readDatasetAnchorSinkId(b.queryId)?.groupCount === undefined);
    const nextSinks = standing.map((b) => {
      const q = queryMap.get(b.queryId);
      return {
        id: b.queryId,
        position: b.params?.position ?? { x: 0, y: 0, z: 0 },
        handle: q?.handle,
        queryText: q && isSinkProducer(q.producer) ? q.producer.text : undefined,
        threshold01: q && isSinkProducer(q.producer) ? q.producer.threshold01 : undefined,
        color: resolveSemanticSinkColor(b.params?.color),
        shell: resolveSinkShellFromBindingParams(b.params),
      };
    });

    const simStore = useSimulationConfigStore.getState();
    const spec = simStore.getForceSpecById(SEMANTIC_SINK_SPEC_ID);
    const params = (spec?.params ?? {}) as SemanticShellFieldParams;
    const currentSinks = params.sinks ?? [];

    const isIdentical = currentSinks.length === nextSinks.length &&
      currentSinks.every((cs, idx) => {
        const ns = nextSinks[idx];
        return ns &&
          cs.id === ns.id &&
          cs.queryText === ns.queryText &&
          cs.threshold01 === ns.threshold01 &&
          cs.color === ns.color &&
          cs.position?.x === ns.position.x &&
          cs.position?.y === ns.position.y &&
          cs.position?.z === ns.position.z &&
          JSON.stringify(cs.shell) === JSON.stringify(ns.shell);
      });

    if (!isIdentical) {
      simStore.updateForceSpecSinks(SEMANTIC_SINK_SPEC_ID, () => nextSinks);
    }
  }, [bindings, queries]);

  // The single scored registry record per sink lives in
  // `useSemanticQueryResultStore.syncRegistry`, keyed `named:sink:<id>`;
  // physics reads scores via `influenceBySink`.
};
