import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { SphereGeometry, type InstancedMesh } from "three";

import { InstancedNodesMaterial } from "../InstancedNodesMaterial";
import { NODE_GEOMETRY_RADIUS } from "../nodeConstants";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";

export const useNodeInstancesController = () => {
  const { projectionRef } = useGraphProjectionRuntime();

  const meshRef = useRef<InstancedMesh>(null);
  // Small dot base geometry (#128, #131); per-node scaling still handled in the coordinator
  const geometry = useMemo(() => new SphereGeometry(NODE_GEOMETRY_RADIUS, 16, 16), []);
  const material = useMemo(
    () => new InstancedNodesMaterial({ color: "#ffffff" }),
    [],
  );

  // Light or dark (#131): the dots' colours are uniforms, switched in place
  // (no React render), then one frame is drawn to show them.
  useEffect(
    () =>
      subscribeSceneTheme((theme) => {
        material.applySceneTheme(theme);
        renderQueue.requestFrame("scene-theme-nodes");
      }),
    [material],
  );

  // The dots' floor on screen (`screenRadiusFloor.ts`) is measured in the canvas's pixels.
  const viewportHeight = useThree((state) => state.size.height);
  const pixelRatio = useThree((state) => state.viewport.dpr);
  useEffect(() => {
    material.setViewport(viewportHeight, pixelRatio);
    renderQueue.requestFrame("node-dot-floor");
  }, [material, viewportHeight, pixelRatio]);

  // Always use projectionRef.current.nodes as the render source of truth: the simulation's
  // nodes() may be filtered by forceLink, hiding active nodes without edges.
  const nodes = projectionRef.current.nodes as SimulationNode[];

  return {
    meshRef,
    geometry,
    nodes,
    material,
  };
};
