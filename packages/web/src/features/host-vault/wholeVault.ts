import { presentHostVaultDatasetId } from "./hostVaultSync";
import { vaultDropQueryId, withVaultDrop } from "./vaultDrop";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { openImportedSource } from "@/features/datasets/model/importGraph";
import { writeAs } from "@/features/interaction/state/recordingFence";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";

export const NO_VAULT = "Semantra has no vault in the Scene.";

/**
 * The vault's own load back on, and the drop's query off. It takes the drop first ({@link withVaultDrop}):
 * a drop still running is ended, so it cannot switch itself on again after this; a drop that comes
 * while this runs waits for it, and wins (this stops switching the vault's load back on).
 * `automatic`: the last view coming back, which nobody asked for, so it is no undo step.
 */
export const showWholeVault = async ({ automatic = false }: { automatic?: boolean } = {}): Promise<void> => {
  const write = writeAs(automatic);
  const datasetId = presentHostVaultDatasetId();
  if (!datasetId) return console.warn(`Semantra: Show the whole vault did nothing. ${NO_VAULT}`);
  await withVaultDrop(datasetId, async ({ isCurrent }) => {
    const queries = useNamedQueryStore.getState().queries;
    const drop = queries.find((query) => query.id === vaultDropQueryId(datasetId));
    if (drop && drop.enabled !== false) await write(() => setStructuralEnabled(drop.id, false));
    let loaded = false;
    for (const query of queries) {
      if (!isCurrent()) return;
      if (query.producer.kind !== "remote") continue;
      const { plan } = query.producer;
      if (plan.sourceId !== datasetId || plan.operation.kind !== "load" || plan.operation.within) continue;
      loaded = true;
      if (query.enabled === false) await write(() => setStructuralEnabled(query.id, true));
    }
    // The vault opens with nothing drawn: the first Show the whole vault makes its load, grouped by folder.
    if (loaded || !isCurrent()) return;
    const source = useSceneDataSourceStore.getState().attachedSources.get(datasetId);
    if (!source) return console.warn(`Semantra: Show the whole vault did nothing. ${NO_VAULT}`);
    await openImportedSource({ sourceId: datasetId, sourceName: source.sourceName, connectorId: source.connectorId }, true, true, automatic);
  });
};
