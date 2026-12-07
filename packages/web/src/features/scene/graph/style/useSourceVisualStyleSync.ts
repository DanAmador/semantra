import { useEffect } from "react";

import { useGraphVisualStyleStore } from "./graphVisualStyleStore";

import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import type { DataSource } from "@/entities/source/sceneDataSourceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useStoreSubscriptions } from "@/shared/hooks/useStoreSubscriptions";

// Shared scan used by both the mount/update effect and the attachedSources
// subscription below: the set of node types currently visible across attached
// sources, feeding ensureTypeColors.
export const collectVisibleSourceTypes = (
  attachedSources: Map<string, DataSource>,
): Set<string> => {
  const visibleTypes = new Set<string>();

  attachedSources.forEach((source) => {
    source.graphData?.nodes.forEach((node) => {
      if (node.type) visibleTypes.add(node.type);
    });
  });

  return visibleTypes;
};

const ensureAttachedSourceTypeColors = (
  attachedSources: Map<string, DataSource>,
): void => {
  useGraphVisualStyleStore.getState().ensureTypeColors(collectVisibleSourceTypes(attachedSources));
};

/**
 * Gives every kind the attached sources show a colour, and applies the ontology's colours. The
 * kind colours are kept with the Workspace (`workspaceDoc.ts`), nowhere else.
 */
export const useSourceVisualStyleSync = () => {
  useEffect(() => {
    const attachedSources = useSceneDataSourceStore.getState().attachedSources;
    ensureAttachedSourceTypeColors(attachedSources);
  }, []);

  useStoreSubscriptions([
    () =>
      useSceneDataSourceStore.subscribe((state, previousState) => {
        if (state.attachedSources === previousState.attachedSources) return;
        ensureAttachedSourceTypeColors(state.attachedSources);
      }),
    () => {
      const applyOntologyColors = (colorMap: Record<string, string>) => {
        const store = useGraphVisualStyleStore.getState();
        Object.entries(colorMap).forEach(([type, color]) => {
          if (type && color) store.setTypeColor(type, color);
        });
      };

      // Apply current colors on mount
      applyOntologyColors(useOntologySchemaStore.getState().nodeColorMap);

      return useOntologySchemaStore.subscribe((state, previousState) => {
        if (state.nodeColorMap === previousState.nodeColorMap) return;
        applyOntologyColors(state.nodeColorMap);
      });
    },
  ]);
};
