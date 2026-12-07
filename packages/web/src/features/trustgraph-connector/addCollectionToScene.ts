import { toast } from "sonner";

import { handleStructuralCommand } from "@/entities/query/command/structuralCommandHandler";
import type { TrustGraphCollection } from "@/entities/query/lib/trustgraphConnector/api";
import { loadAllIntoScene } from "@/features/scene/query-explorer/loadAllControls";
import { errorMessage } from "@/shared/lib/errors";

/** Binds a collection as a Dataset (its id the collection's) and loads its whole graph. */
export const addCollectionToScene = async (collection: TrustGraphCollection): Promise<void> => {
  await handleStructuralCommand(
    { family: "structural", kind: "attach", sourceId: collection.id, sourceName: collection.name, connectorId: "trustgraph" },
    {},
  );
  try {
    await loadAllIntoScene(collection.id, collection.name);
  } catch (error) {
    toast.error(`Couldn't load ${collection.name} from TrustGraph.`, { description: errorMessage(error, "Unknown error") });
  }
};
