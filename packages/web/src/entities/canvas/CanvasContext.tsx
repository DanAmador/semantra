import { createContext, useContext, type MutableRefObject, type ReactNode } from "react";
import type { InstancedMesh } from "three";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";

// Minimal canvas context consumed by features outside of scene; scene provides this alongside GraphContext using the same underlying refs.
export interface CanvasContextValue {
  meshRef: MutableRefObject<InstancedMesh | null>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
}

const CanvasContext = createContext<CanvasContextValue | null>(null);

export const CanvasContextProvider = ({
  value,
  children,
}: {
  value: CanvasContextValue;
  children: ReactNode;
}) => <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;

export const useCanvasContext = (): CanvasContextValue => {
  const ctx = useContext(CanvasContext);
  if (!ctx) throw new Error("useCanvasContext must be used within a CanvasContextProvider");
  return ctx;
};
