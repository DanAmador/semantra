import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

import type { BatchedEdgesMaterial } from "../BatchedEdgesMaterial";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";

/**
 * A route's floor and paper band on screen (#236) are measured in the canvas's pixels, as the
 * dots' floor is (`useNodeInstancesController`): the link material hears the canvas's height and
 * pixel ratio when either changes, never per frame.
 */
export const useEdgeViewport = (material: BatchedEdgesMaterial) => {
  const viewportHeight = useThree((state) => state.size.height);
  const pixelRatio = useThree((state) => state.viewport.dpr);
  useEffect(() => {
    material.setViewport(viewportHeight, pixelRatio);
    renderQueue.requestFrame("route-floor");
  }, [material, viewportHeight, pixelRatio]);
};
