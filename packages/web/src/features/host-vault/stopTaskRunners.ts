import type { HostGlue } from "./hostGlue";

import { readRunner } from "@/entities/query/lib/importedConnector/readRunner";
import { groupingAlgorithmRunner } from "@/features/scene/derivation/groupings/groupingAlgorithmRunner";
import { placesRunner } from "@/features/scene/graph/simulation/lib/placesRunner";
import { stopFileTextRunner } from "@/features/workspace-pages/dataset/fileTextRunner";

/**
 * The app's task runners start their Workers lazily and keep them for the page's life. Inside a host
 * the page outlives the app: a closed view, or a disabled plugin, would keep every Worker (and the old
 * bundle) alive. This ends them when the app leaves the host; a later task starts a new one (F23).
 * Similar's Worker has its own end (`endHostEmbedding`).
 */
export const stopTaskRunners: HostGlue = () => () => {
  groupingAlgorithmRunner.stop();
  placesRunner.stop();
  readRunner.stop();
  stopFileTextRunner();
};
