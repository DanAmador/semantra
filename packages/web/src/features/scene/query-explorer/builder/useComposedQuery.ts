import { generateUUID } from "@semantra/core";
import { useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useGraphStore } from "@/entities/brain/store";
import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandNamedQuery } from "@/entities/query/command/text";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import {
  byQueryResult,
  type Effector,
  type Source,
} from "@/entities/query/model/derivedQuery";
import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useFirstAttachedSourceId } from "@/entities/source/sceneDataSourceStore";
import { evaluateQueryGraph } from "@/features/scene/derivation/evaluateQueryGraph";

export interface ComposedQuery {
  /** NamedQuery operands → composer suggestion/ref vocabulary. */
  namedQueries: CommandNamedQuery[];
  /** Map a `byQueryResult` id back to a `@handle` for serialization. */
  handleForResultId: (resultId: string) => string | undefined;
  /** Orchestrate + paint the composed top query (traversal applyEffect). */
  runTop: (apply: Extract<QueryCommand, { kind: "applyEffect" }>) => void;
  /** Run a single operand (and its transitive deps) on demand. */
  runOperand: (nq: NamedQuery) => void;
}

/** Bridges the builder tree to the orchestrated evaluator: runs the composed top query through `evaluateQueryGraph`, then persists it as a `DerivedQuery` so normal derivation paints it. */
export const useComposedQuery = (): ComposedQuery => {
  const namedStoreQueries = useNamedQueryStore(
    useShallow((s) => s.queries.filter((q) => q.id !== "system-projection-dimming"))
  );
  const setStatus = useNamedQueryStore((s) => s.setStatus);
  const firstSourceId = useFirstAttachedSourceId();
  const sourceId = firstSourceId ?? "default";

  const namedQueries = useMemo<CommandNamedQuery[]>(
    () =>
      namedStoreQueries.map((q) => ({
        handle: q.handle,
        id: q.id,
        resultId: resultIdForNamedQuery(q),
        label: q.label,
      })),
    [namedStoreQueries]
  );

  const handleForResultId = useCallback(
    (resultId: string): string | undefined =>
      namedStoreQueries.find((q) => resultIdForNamedQuery(q) === resultId)?.handle,
    [namedStoreQueries]
  );

  const evaluate = useCallback(
    (topSource: Source, effectors: Effector[]) => {
      const brain = useGraphStore.getState().brain;
      void evaluateQueryGraph(topSource, effectors, {
        brain,
        sourceId,
        lookupByResultId: (resultId) =>
          useNamedQueryStore
            .getState()
            .queries.find((q) => resultIdForNamedQuery(q) === resultId),
        runQuery: (nq) => runNamedQuery(nq, { brain, sourceId }),
        setStatus,
      });
    },
    [sourceId, setStatus]
  );

  const runTop = useCallback(
    async (apply: Extract<QueryCommand, { kind: "applyEffect" }>) => {
      if (apply.source) {
        evaluate(apply.source, apply.effectors ?? []);
      }
      const queryId = `query:${generateUUID()}`;
      const handle = `autogen_${queryId.replace(/[^a-zA-Z0-9]/g, "")}`;
      useNamedQueryStore.getState().upsert({
        id: queryId,
        handle,
        label: apply.label ?? "Query",
        producer: apply.producer ?? {
          kind: "pipeline",
          source: apply.source!,
          effectors: apply.effectors!,
        },
      });
      upsertQueryAction({
        queryId,
        action: apply.action,
        enabled: true,
        origin: "user",
      });
    },
    [evaluate]
  );

  const runOperand = useCallback(
    (nq: NamedQuery) => evaluate(byQueryResult(resultIdForNamedQuery(nq)), []),
    [evaluate]
  );

  return { namedQueries, handleForResultId, runTop, runOperand };
};
