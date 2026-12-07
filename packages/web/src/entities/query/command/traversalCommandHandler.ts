import { generateUUID } from "@semantra/core";

import {
  removeQueryAction,
  setQueryAction,
  setQueryActionEnabled,
  upsertQueryAction,
} from "./actionBindingCommands";
import type { TraversalCommand } from "./queryCommand";

import { useOntologyQueryStore } from "@/entities/ontology/store/ontologyQueryStore";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { slugifyHandle, uniqueHandle } from "@/entities/query/model/namedQuery";
import type { BindingAction } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { editAndRerunNamedQuery } from "@/features/scene/query-explorer/restoreScene";

export const handleTraversalCommand = async (cmd: TraversalCommand): Promise<void> => {
  const named = useNamedQueryStore.getState();
  const ontology = useOntologyQueryStore.getState();

  switch (cmd.kind) {
    case "hideKind":
      ontology.setNodeKindActive(cmd.nodeKind, false);
      return;
    case "showKind":
      ontology.setNodeKindActive(cmd.nodeKind, true);
      return;
    case "applyEffect": {
      const id = cmd.id ?? `query:effect:${generateUUID()}`;
      const handle = `autogen_${id.replace(/[^a-zA-Z0-9]/g, "")}`;

      named.upsert({
        id,
        handle,
        label: cmd.label,
        parentId: cmd.parentId,
        producer: cmd.producer ?? {
          kind: "pipeline" as const,
          source: cmd.source!,
          effectors: cmd.effectors!,
        },
      });


      upsertQueryAction({
        queryId: id,
        action: cmd.action as BindingAction,
        enabled: true,
        origin: "user",
      });
      return;
    }
    case "addLine": {
      // One write, so one undo step. No `action`: nothing is hidden, dimmed, highlighted or
      // selected; the line is a person's query line (`isConsoleLine`) read live by the `queries` key.
      const id = `query:line:${generateUUID()}`;
      named.upsert({
        id,
        handle: cmd.handle
          ? uniqueHandle(slugifyHandle(cmd.handle), queryHandleSet(named.queries))
          : `autogen_${id.replace(/[^a-zA-Z0-9]/g, "")}`,
        ...(cmd.label ? { label: cmd.label } : {}),
        origin: "user",
        producer: { kind: "pipeline", source: cmd.source, effectors: [] },
      });
      return;
    }
    case "setAction":
      setQueryAction(cmd.id, cmd.action);
      return;
    case "rename":
      named.setLabel(cmd.id, cmd.label);
      return;
    case "remove": {
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === cmd.id);
      if (query) {
        const status = namedStore.status[query.handle];
        if (status?.materializations?.length) {
          const sceneStore = useSceneDataSourceStore.getState();
          for (const mat of status.materializations) {
            sceneStore.despawnSubgraph(mat.sourceId, query.id);
          }
        }
        named.removeByHandle(query.handle);
      }
      removeQueryAction(cmd.id);
      return;
    }
    case "setEnabled":
      setQueryActionEnabled(cmd.id, cmd.enabled);
      return;
    case "editNamed":
      await editAndRerunNamedQuery(cmd.query);
      return;
  }
};
