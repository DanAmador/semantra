import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/**
 * The sink fan-out's view of meaning that arrives later (`ConnectorDefinition.meaningWatch`). Which
 * sources can score is decided when the fan-out is built, so it has to hear when a source's vectors
 * arrive, or are made whole: `useSemanticQueryRuntime` reads {@link meaningSignature} through
 * `useSyncExternalStore`, and builds its sources and its cache keys over it. No connector is named here.
 */

interface SourceRef { sourceId: string; connectorId?: ConnectorId | undefined }

const watchOf = (connectorId: ConnectorId | undefined) => (connectorId ? connectorRegistry.get(connectorId)?.meaningWatch : undefined);

/** Subscribes to every connector that watches meaning. */
export const subscribeMeaning = (listener: () => void): (() => void) => {
  const stops = connectorRegistry
    .all()
    .flatMap((connector) => (connector.meaningWatch ? [connector.meaningWatch.subscribe(listener)] : []));
  return () => {
    for (const stop of stops) stop();
  };
};

/** The revision of one source's meaning; 0 for a source whose connector does not watch it. */
export const meaningRevisionOf = ({ sourceId, connectorId }: SourceRef): number => watchOf(connectorId)?.revision(sourceId) ?? 0;

/** Whether one source's vectors are on the way (and it stores none yet). */
export const meaningPendingOf = ({ sourceId, connectorId }: SourceRef): boolean => watchOf(connectorId)?.pending(sourceId) ?? false;

/**
 * One string over every attached source's meaning revision and pending flag: equal while nothing
 * changed, so a snapshot of it never re-renders a hook for nothing.
 */
export const meaningSignature = (): string => {
  const parts: string[] = [];
  for (const source of useSceneDataSourceStore.getState().attachedSources.values()) {
    if (!watchOf(source.connectorId)) continue;
    parts.push(`${source.sourceId}=${meaningRevisionOf(source)}${meaningPendingOf(source) ? "!" : ""}`);
  }
  return parts.join("|");
};
