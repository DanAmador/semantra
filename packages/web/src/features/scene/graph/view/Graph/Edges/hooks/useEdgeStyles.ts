import { useCallback, useMemo } from "react";

import { DEFAULT_EDGE_STYLES, edgeStateToShaderIndex } from "../edgeConstants";
import { resolveEdgeState } from "../utils/edgeState";

import { useGraphStore } from "@/entities/brain/store";
import type { LinkObject } from "@/shared/types/graphData";
import type { EdgeStyle, EdgeVisualState } from "@/shared/types/visualState";

interface EdgeStyles {
  getEdgeStyle: (link: LinkObject) => EdgeStyle;
  getEdgeState: (link: LinkObject) => number;
  getEdgeVisualState: (link: LinkObject) => EdgeVisualState;
}

// Style accessors for graph edges; reads attributes from brain's graph (source of truth).
export const useEdgeStyles = (): EdgeStyles => {
  const { brain } = useGraphStore();

  const getEdgeStyle = useCallback(
    (link: LinkObject): EdgeStyle => {
      const state = resolveEdgeState(link, brain);
      const baseStyle = DEFAULT_EDGE_STYLES[state];

      return {
        ...baseStyle,
        state,
      };
    },
    [brain]
  );

  const getEdgeState = useCallback(
    (link: LinkObject): number => {
      const state = resolveEdgeState(link, brain);
      return edgeStateToShaderIndex(state);
    },
    [brain]
  );

  const getEdgeVisualState = useCallback(
    (link: LinkObject): EdgeVisualState => resolveEdgeState(link, brain),
    [brain]
  );

  return useMemo(
    () => ({
      getEdgeStyle,
      getEdgeState,
      getEdgeVisualState,
    }),
    [getEdgeStyle, getEdgeState, getEdgeVisualState]
  );
};
