import { createContext, useContext, type ReactNode, type MutableRefObject } from "react";

export type FrameCallback = () => void;

export interface GraphFrameRuntime {
  registerFrameCallback: (callback: FrameCallback) => () => void;
  frameCallbacksRef: MutableRefObject<Set<FrameCallback>>;
}

const GraphFrameRuntimeContext = createContext<GraphFrameRuntime | null>(null);

export const GraphFrameRuntimeProvider = ({
  value,
  children,
}: {
  value: GraphFrameRuntime;
  children: ReactNode;
}) => (
  <GraphFrameRuntimeContext.Provider value={value}>
    {children}
  </GraphFrameRuntimeContext.Provider>
);

export const useGraphFrameRuntime = () => {
  const context = useContext(GraphFrameRuntimeContext);
  if (!context) {
    throw new Error(
      "useGraphFrameRuntime must be used within a GraphFrameRuntimeProvider"
    );
  }
  return context;
};
