import { useMemo } from "react";

import { connectorRegistry } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/** Resolves the active source's connector-capability bindings, connector-blind. Do NOT memoize these reads, downstream `useMemo` deps rely on their stable registry identity; only `entitySearchHost` is memoized. */
export const useConnectorBindings = (sourceId: string) => {
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const activeSource = attachedSources.get(sourceId);
  const connectorId = activeSource?.connectorId;
  // The triple branch of `entityTermAtCaret` is pure/connector-blind, so the palette resolves the active connector's phrases once here, computed before `composerState` so property/open pills render live inline.
  const propertyPhrases = connectorId
    ? connectorRegistry.get(connectorId)?.propertyPhrases
    : undefined;
  // Connector-blind phrase->property vocabulary for the predicate-row dedup in `tripleSlotSuggestions.ts`.
  const propertyVocabulary = connectorId
    ? connectorRegistry.get(connectorId)?.propertyVocabulary
    : undefined;

  const entitySearch = connectorId
    ? connectorRegistry.get(connectorId)?.searchEntities
    : undefined;
  const canSearchEntities = Boolean(entitySearch);
  // The slot composers resolve *references*, not runnable rows, so they use `resolveEntities` (no source needed) rather than `searchEntities` (needs a source, hard-returns `[]` without one).
  const resolveEntities = connectorId
    ? connectorRegistry.get(connectorId)?.resolveEntities
    : undefined;
  // Bound to the active source (#262): a file's search covers only its own Dataset, never another
  // dropped file's, so a pick is always one the bound source can route.
  const boundSourceId = activeSource?.sourceId;
  const entityResolve = useMemo(
    () =>
      resolveEntities && boundSourceId
        ? (input: { query: string; signal?: AbortSignal }) =>
            resolveEntities({ ...input, sourceId: boundSourceId })
        : resolveEntities,
    [resolveEntities, boundSourceId]
  );
  // A candidate carries a whole remote plan naming the source it runs against, so the palette resolves the active source once here and hands it down.
  const entitySearchHost = useMemo(
    () =>
      activeSource
        ? { sourceId: activeSource.sourceId, sourceName: activeSource.sourceName }
        : undefined,
    [activeSource]
  );

  return {
    activeSource,
    connectorId,
    propertyPhrases,
    propertyVocabulary,
    entitySearch,
    canSearchEntities,
    entityResolve,
    entitySearchHost,
  };
};
