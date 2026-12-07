import { useGraphStore } from "@/entities/brain/store";
import { connectorSupports } from "@/entities/query/lib/connectorRuntime";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { connectorRegistry } from "@/entities/query/model/connector";
import { uniqueHandle } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore, type DataSource } from "@/entities/source/sceneDataSourceStore";
import { errorMessage } from "@/shared/lib/errors";

export interface LoadIntoSceneOptions {
  signal?: AbortSignal;
}

export interface LoadableSceneSource {
  sourceId: string;
  sourceName: string;
}

/**
 * Stable descriptor id for a source's "load everything" query. Named once and
 * shared: `loadAllIntoScene` mints under it and readers look the row up by it, so
 * re-running re-materializes the same entry rather than stacking duplicates.
 */
const loadAllDescriptorId = (sourceId: string): string => `load-all:${sourceId}`;

/** Mirrors the availability check `restoreScene.ts`'s `findUnavailableSources` does: a
 *  connector with no `isSourceAvailable` is assumed always available, never assumed gone. */
const sourceIsAvailable = (source: Pick<DataSource, "connectorId" | "sourceId">): boolean => {
  const connector = connectorRegistry.get(source.connectorId);
  return connector?.isSourceAvailable ? connector.isSourceAvailable(source.sourceId) : true;
};

const loadCapableSources = (): DataSource[] =>
  Array.from(useSceneDataSourceStore.getState().attachedSources.values()).filter((source) =>
    connectorSupports(source.connectorId, "load")
  );

/** Attached, load-capable sources whose data can actually be loaded right now. */
export const loadableSceneSources = (): LoadableSceneSource[] =>
  loadCapableSources()
    .filter(sourceIsAvailable)
    .map((source) => ({ sourceId: source.sourceId, sourceName: source.sourceName }));

/**
 * The load-capable sources {@link loadableSceneSources} leaves out because their data
 * isn't available right now (#111 fix-round-1: a restore no longer detaches an
 * unavailable source, so a permanently-attached-but-unavailable ghost, e.g. a
 * user-dropped file a reload couldn't restore, otherwise stayed silently invisible to
 * "load all"). Named so the caller can tell the user which sources it skipped instead
 * of just doing less than the command implied.
 */
export const unavailableLoadableSceneSources = (): LoadableSceneSource[] =>
  loadCapableSources()
    .filter((source) => !sourceIsAvailable(source))
    .map((source) => ({ sourceId: source.sourceId, sourceName: source.sourceName }));

/** Materializes a source's entire graph into the scene as a `load` remote query, registered so it shows up in the Query Explorer and can be toggled/removed. Idempotent per project via a stable `load-all:<sourceId>` descriptor id. */
export const loadAllIntoScene = async (
  sourceId: string,
  sourceName: string,
  options: LoadIntoSceneOptions = {}
): Promise<void> => {
  const namedStore = useNamedQueryStore.getState();
  const id = loadAllDescriptorId(sourceId);
  let namedQuery = namedStore.queries.find((q) => q.id === id);
  if (!namedQuery) {
    const connectorId = useSceneDataSourceStore.getState().attachedSources.get(sourceId)?.connectorId;
    if (!connectorId) throw new Error(`"${sourceName}" is not in the Scene.`);
    const taken = queryHandleSet(namedStore.queries);
    const handle = uniqueHandle(`loadall_${sourceId.toLowerCase().replace(/[^a-z0-9]/g, "")}`, taken);
    namedQuery = {
      id,
      handle,
      label: `Load All: ${sourceName}`,
      producer: {
        kind: "remote",
        plan: { kind: "remote", connectorId, sourceId, sourceName, operation: { kind: "load" } },
      },
      origin: "system",
    };
    namedStore.upsert(namedQuery);
  }
  namedStore.setStatus(namedQuery.handle, { state: "running", enabled: true });

  try {
    await runNamedQuery(namedQuery, { brain: useGraphStore.getState().brain, sourceId, signal: options.signal });
  } catch (error) {
    namedStore.setStatus(namedQuery.handle, {
      state: "error",
      error: errorMessage(error, String(error)),
      enabled: false,
    });
    throw error;
  }
};
