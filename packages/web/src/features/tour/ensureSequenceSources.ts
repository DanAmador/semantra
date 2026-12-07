import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import { sequenceUniverse, type QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { refetchSampleGraph, sampleGraphForSourceName } from "@/features/datasets/model/sampleGraphs";

interface SourceRef {
  sourceId: string;
  sourceName: string;
  connectorId: ConnectorId;
}

/** The sources the sequence's own remote queries are bound to, one entry per source. */
const sourcesOf = (sequence: QuerySequence): SourceRef[] => {
  const { byHandle } = useNamedQueryStore.getState();
  const sources = new Map<string, SourceRef>();
  for (const handle of sequenceUniverse(sequence)) {
    const producer = byHandle(handle)?.producer;
    if (producer?.kind !== "remote") continue;
    const { sourceId, sourceName, connectorId } = producer.plan;
    if (!sources.has(sourceId)) sources.set(sourceId, { sourceId, sourceName, connectorId });
  }
  return [...sources.values()];
};

/**
 * Make every source a sequence's queries name ready before a block plays: a bundled sample
 * whose data this session has not read yet is fetched again (the same recovery a Scene restore
 * does, `restoreScene.ts`), and a session source that is not attached is attached, so it shows
 * in the Datasets drawer like any other.
 *
 * The demo tour is what needs it: its first beat loads the Graphify sample, which lives in
 * memory only, so a fresh visit, a reload, or a tour upgraded from an older build has no data
 * behind the beat's load query. Never throws: a source it cannot ready leaves that query to
 * fail on its own, which the block records like any other failure.
 */
export const ensureSequenceSources = async (sequence: QuerySequence): Promise<void> => {
  for (const source of sourcesOf(sequence)) {
    const connector = connectorRegistry.get(source.connectorId);
    try {
      if (connector?.isSourceAvailable && !connector.isSourceAvailable(source.sourceId)) {
        const sample = sampleGraphForSourceName(source.sourceName);
        if (!sample) continue;
        const read = await refetchSampleGraph(sample);
        // A changed asset reads under another id: its queries would name data that is gone.
        if (read.sourceId !== source.sourceId) continue;
      }
      // Only session sources: a fetched source (Wikidata) is the Scene route's to attach.
      if (
        connector?.materialization === "client-import" &&
        !useSceneDataSourceStore.getState().attachedSources.has(source.sourceId)
      ) {
        await runQueryCommand(attachSourceCommand(source));
      }
    } catch {
      // Left to the block's own failure reporting (see above).
    }
  }
};
