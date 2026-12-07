import { useEffect } from "react";

import type { BatchedEdgesMaterial } from "../BatchedEdgesMaterial";
import { useEdgeGroupStore } from "../edgeGroups";

/**
 * Keeps the link shader's Group colours as the Outline Grouping's, and refills the buffers when
 * the Groups themselves move (a node in another region, a new Grouping): each link's Groups and
 * its lane's crowd are written at a rebuild. A colour-only change (a recolour) touches the table.
 */
export const useEdgeGroups = (material: BatchedEdgesMaterial, rebuildEdges: () => void) => {
  useEffect(() => {
    let last = useEdgeGroupStore.getState().groups;
    material.setGroupColors(last?.colors ?? []);
    return useEdgeGroupStore.subscribe(({ groups }) => {
      if (groups === last) return;
      const regionsChanged = groups?.regionByNode !== last?.regionByNode;
      last = groups;
      material.setGroupColors(groups?.colors ?? []);
      if (regionsChanged) rebuildEdges();
    });
  }, [material, rebuildEdges]);
};
