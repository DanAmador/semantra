import { useMemo } from "react";

import { type LocalEntity } from "./PathComposer";
import { typingSources } from "./webSearch";

import { useGraphStore } from "@/entities/brain/store";
import { selectInactiveNodeKinds } from "@/entities/ontology/store/ontologyQueryStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import type { PathSource } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  useSelectedEdgeKeys,
  useSelectedNodeIds,
} from "@/features/interaction/state/selectedIds";
import { commandGroupsOfLine, useCommandGroups } from "@/features/query-authoring/commandGroups";
import { useGraphEntities } from "@/features/query-authoring/useGraphEntities";
import { useGroupingKeyVocabulary } from "@/features/scene/derivation/groupings/useGroupingKeyVocabulary";
import { resolvePathRoute } from "@/features/scene/derivation/pathRoute";
import { orderableFields } from "@/features/scene/sequence/orderByField";

/** Whether the Scene draws at least one link of this path's route now (#262). */
export const sceneDrawsRoute = (path: PathSource): boolean =>
  resolvePathRoute(useGraphStore.getState().brain, path).edges.size > 0;

/** Assembles the `CommandContext` the parser/index reads, plus scope label, named-query projection, and empty-scene flag. Keep exactly ONE `useMemo` here, memo identity is load-bearing for commandIndex's Fuse cache. */
export const useQueryContext = () => {
  const nodeTags = useOntologySchemaStore((s) => s.nodeTags);
  const linkTags = useOntologySchemaStore((s) => s.linkTags);
  const inactiveNodeKinds = useQueryProjection(selectInactiveNodeKinds);
  const selectedNodeIds = useSelectedNodeIds();
  const selectedEdgeKeys = useSelectedEdgeKeys();
  const namedQueries = useNamedQueryStore((s) => s.queries);
  const commandNamedQueries = useMemo(
    () =>
      namedQueries.map((q) => ({
        handle: q.handle,
        id: q.id,
        resultId: resultIdForNamedQuery(q),
        label: q.label,
      })),
    [namedQueries]
  );

  // The data sources the Scene has attached.
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const localEntities: LocalEntity[] = useGraphEntities();
  // #123: the keys `group by` can use on this scene's data.
  const groupingKeys = useGroupingKeyVocabulary();
  // #124: the active Grouping's Groups, for `hide`, `show` and `highlight <group>`.
  const groups = useCommandGroups();
  const queryContext = useMemo(
    () => ({
      knownKinds: Array.from(nodeTags),
      knownEdgeTypes: Array.from(linkTags),
      entities: localEntities,
      // The attached set: every source the Scene can run a command against as someone types.
      dataSources: typingSources(Array.from(attachedSources.values())).map((active) => ({
        sourceId: active.sourceId,
        sourceName: active.sourceName,
        connectorId: active.connectorId,
        status: active.status,
        attached: true,
      })),
      selectedNodeIds: Array.from(selectedNodeIds),
      selectedEdgeKeys: Array.from(selectedEdgeKeys),
      isKindHidden: (kind: string) => inactiveNodeKinds.has(kind),
      groupingKeys,
      // Read lazily, only when the text is an `order by` command; typed `order by` still takes any field.
      orderFields: (kind?: string) => orderableFields(kind, { includeIds: true }),
      groups,
      // #238: a path stop names a Group of any Grouping line, read when the stop is parsed.
      groupsOfLine: commandGroupsOfLine,
      // The queries `@handle` names; a Group stop's Grouping line is found by its handle (#238).
      namedQueries: commandNamedQueries,
      // #262: one `path` verb asks the bound source only when the Scene draws no route. Read
      // lazily against the live brain, when a plain `path A to B` resolves.
      sceneRoute: sceneDrawsRoute,
    }),
    [
      nodeTags,
      linkTags,
      localEntities,
      attachedSources,
      selectedNodeIds,
      selectedEdgeKeys,
      inactiveNodeKinds,
      groupingKeys,
      groups,
      commandNamedQueries,
    ]
  );
  const scopeLabel = useMemo(
    () =>
      typingSources(Array.from(attachedSources.values()))
        .map((s) => s.sourceName)
        .filter(Boolean)
        .join(", "),
    [attachedSources]
  );

  // A first-timer's scene has no queries yet, which boosts `seed` and quick-starts and sinks grammar-token rows under "Advanced".
  const sceneIsEmpty = namedQueries.length === 0;

  return { queryContext, scopeLabel, commandNamedQueries, localEntities, sceneIsEmpty };
};
