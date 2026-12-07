import { useMemo, useDeferredValue } from "react";

import {
  buildRenderTree,
  segment,
  type RenderNode,
  type Segment,
} from "../composerSegments";
import { withSelectVerb } from "../leadingVerb";

import { selectInactiveNodeKinds } from "@/entities/ontology/store/ontologyQueryStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import {
  parseCommandText,
  type CommandDataSource,
  type CommandNamedQuery,
  type QueryTextContext,
} from "@/entities/query/command/text";
import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import { entityLabelsFromPlan } from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  useSelectedEdgeKeys,
  useSelectedNodeIds,
} from "@/features/interaction/state/selectedIds";
import { commandGroupsOfLine, useCommandGroups } from "@/features/query-authoring/commandGroups";
import { useGraphEntities } from "@/features/query-authoring/useGraphEntities";


const EMPTY_ARRAY: string[] = [];

/** Every id->label a persisted remote plan resolved, merged across queries, so a reloaded workspace still pills `Label (Id)` refs. Module-level so `useShallow` keeps it referentially stable. */
const selectRemoteEntityLabels: QueryProjection<ReadonlyMap<string, string>> = (
  queries
) => {
  const merged = new Map<string, string>();
  for (const query of queries) {
    if (query.producer.kind !== "remote") continue;
    for (const [id, label] of entityLabelsFromPlan(query.producer.plan)) {
      merged.set(id, label);
    }
  }
  return merged;
};

interface UseComposerParseStateOptions {
  value: string;
  focused: boolean;
  caret: number;
  selectorOnly?: boolean;
  namedQueries?: readonly CommandNamedQuery[];
  /** Connector id -> resolved label, so `Q20811` renders as the pill `Ada`.
   *  Supplied by the surface that resolved it; the composer never fetches. */
  entityLabels?: ReadonlyMap<string, string>;
  /** Opt-in property vocabulary triggering `segment()`'s triple recognizer;
   *  omitted (and inert) everywhere except the palette. */
  propertyPhrases?: readonly string[];
}

export const useComposerParseState = ({
  value,
  focused,
  caret,
  selectorOnly = false,
  namedQueries,
  entityLabels,
  propertyPhrases,
}: UseComposerParseStateOptions) => {
  const nodeTags = useOntologySchemaStore((s) => s.nodeTags);
  const linkTags = useOntologySchemaStore((s) => s.linkTags);
  const isSelectionActive = focused || value.includes("selected");
  const selectedNodeIds = useSelectedNodeIds(isSelectionActive);
  const selectedEdgeKeys = useSelectedEdgeKeys(isSelectionActive);
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  // Same kind-visibility source as the command palette, so kind toggles surface
  // identically in both chromes.
  const inactiveNodeKinds = useQueryProjection(selectInactiveNodeKinds);
  // Labels recovered from persisted remote plans; a session-supplied map (the
  // palette's live proposal) wins on overlap since it reflects the in-progress pick.
  const persistedEntityLabels = useQueryProjection(selectRemoteEntityLabels);
  const mergedEntityLabels = useMemo(() => {
    if (!entityLabels || entityLabels.size === 0) return persistedEntityLabels;
    const merged = new Map(persistedEntityLabels);
    for (const [id, label] of entityLabels) merged.set(id, label);
    return merged;
  }, [entityLabels, persistedEntityLabels]);

  const entities = useGraphEntities();
  // The same Groups as the command palette (#124), so `hide <group>` reads alike in both chromes.
  const groups = useCommandGroups();

  const dataSources = useMemo<CommandDataSource[]>(
    () =>
      Array.from(attachedSources.values()).map((active) => ({
        sourceId: active.sourceId,
        sourceName: active.sourceName,
        connectorId: active.connectorId,
        status: active.status,
        attached: true,
      })),
    [attachedSources]
  );

  const parserContext = useMemo<QueryTextContext>(
    () => ({
      knownKinds: Array.from(nodeTags),
      knownEdgeTypes: Array.from(linkTags),
      entities,
      dataSources,
      selectedNodeIds: Array.from(selectedNodeIds),
      selectedEdgeKeys: Array.from(selectedEdgeKeys),
      namedQueries,
      isKindHidden: (kind) => inactiveNodeKinds.has(kind),
      groups,
      groupsOfLine: commandGroupsOfLine,
    }),
    [nodeTags, linkTags, entities, dataSources, selectedNodeIds, selectedEdgeKeys, namedQueries, inactiveNodeKinds, groups]
  );

  const suggestContext = useMemo<QueryTextContext>(
    () => ({
      knownKinds: Array.from(nodeTags),
      knownEdgeTypes: Array.from(linkTags),
      entities,
      dataSources,
      selectedNodeIds: EMPTY_ARRAY,
      selectedEdgeKeys: EMPTY_ARRAY,
      namedQueries,
    }),
    [nodeTags, linkTags, entities, dataSources, namedQueries]
  );

  const segments = useMemo<Segment[]>(
    () => segment(value, focused ? caret : undefined, nodeTags, mergedEntityLabels, propertyPhrases),
    [value, focused, caret, nodeTags, mergedEntityLabels, propertyPhrases]
  );

  // Caret-free view: what the text IS, regardless of what's being typed. The
  // deletion decision reads this, not the caret-aware `segments` above, or
  // Backspace would erode a committed ref's id one character at a time.
  const committedSegments = useMemo<Segment[]>(
    () => segment(value, undefined, nodeTags, mergedEntityLabels, propertyPhrases),
    [value, nodeTags, mergedEntityLabels, propertyPhrases]
  );

  const renderTree = useMemo<RenderNode[]>(
    () => buildRenderTree(segments),
    [segments]
  );

  const hasSetAlgebra = useMemo(
    () =>
      segments.some(
        (seg) =>
          seg.kind === "pill" &&
          (seg.token.category === "set-op" || seg.token.category === "text")
      ),
    [segments]
  );

  const deferredValue = useDeferredValue(value);

  const candidates = useMemo<CommandCandidate[]>(
    () =>
      deferredValue.trim()
        ? parseCommandText(selectorOnly ? withSelectVerb(deferredValue) : deferredValue, parserContext)
        : [],
    [deferredValue, parserContext, selectorOnly]
  );

  const best = candidates.find((c) => !c.disabled) ?? candidates[0];

  const warning =
    best?.diagnostics.find((d) => d.severity === "error") ?? best?.diagnostics[0];

  return {
    nodeTags,
    linkTags,
    parserContext,
    suggestContext,
    segments,
    committedSegments,
    renderTree,
    hasSetAlgebra,
    candidates,
    best,
    warning,
  };
};
