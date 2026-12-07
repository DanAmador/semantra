import { useCallback } from "react";

import { buildEdgeIdentifier } from "../EdgeBufferManager";

import type { EdgeBufferApi } from "./useEdgeBuffers";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import {
  useGraphEvents,
  type EdgeAddedPayload,
  type EdgeAttributesUpdatedPayload,
  type EdgeDroppedPayload,
} from "@/entities/brain/store";
import type { LinkObject } from "@/shared/types/graphData";

interface UseEdgeEventHandlersArgs {
  bufferApi: EdgeBufferApi;
  upsertEdge: (link: LinkObject<BrainNodeAttributes, BrainLinkAttributes>) => void;
  removeEdgeFromBuffers: (edgeKey: string, fallbackId?: string) => boolean;
}

export const useEdgeEventHandlers = ({
  bufferApi,
  upsertEdge,
  removeEdgeFromBuffers,
}: UseEdgeEventHandlersArgs) => {
  const brain = useGraphStore((state) => state.brain);

  const handleEdgeAdded = useCallback(
    ({ key, source, target, attributes }: EdgeAddedPayload) => {
      const link = {
        ...attributes,
        id: key,
        source,
        target,
      } as LinkObject<BrainNodeAttributes, BrainLinkAttributes>;
      upsertEdge(link);
    },
    [upsertEdge]
  );

  const handleEdgeDropped = useCallback(
    ({ key, source, target }: EdgeDroppedPayload) => {
      removeEdgeFromBuffers(key, buildEdgeIdentifier(source, target));
    },
    [removeEdgeFromBuffers]
  );

  const handleEdgeAttributesUpdated = useCallback(
    ({ key }: EdgeAttributesUpdatedPayload) => {
      const graph = brain.graph;
      if (!graph.hasEdge(key)) {
        return;
      }

      // Read full attributes from graph (event payload may only contain changed attributes)
      const edgeAttributes = graph.getEdgeAttributes(key) as BrainLinkAttributes;
      const isActive = (edgeAttributes.active as boolean | undefined) !== false;

      if (!isActive) {
        if (!removeEdgeFromBuffers(key)) {
          const extremities = graph.extremities(key);
          if (extremities && extremities.length === 2) {
            removeEdgeFromBuffers(key, buildEdgeIdentifier(extremities[0], extremities[1]));
          }
        }
        return;
      }

      const extremities = graph.extremities(key);
      if (!extremities || extremities.length !== 2) {
        return;
      }

      const [source, target] = extremities;
      const link = {
        ...edgeAttributes,
        id: key,
        source,
        target,
      } as LinkObject<BrainNodeAttributes, BrainLinkAttributes>;
      
      // Always upsert so the buffer stays in sync with persistent graph-owned
      // attributes and any structural metadata changes on the edge.
      upsertEdge(link);
    },
    [brain, removeEdgeFromBuffers, upsertEdge]
  );

  const handleCleared = useCallback(() => {
    bufferApi.manager.clear();
    bufferApi.clearBuffers();
    bufferApi.updateDrawRange();
  }, [bufferApi]);

  useGraphEvents({
    edgeAdded: handleEdgeAdded,
    edgeDropped: handleEdgeDropped,
    edgeAttributesUpdated: handleEdgeAttributesUpdated,
    cleared: handleCleared,
  });
};
