import { useEffect, useRef } from "react";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import { isWikidataId } from "@/entities/query/lib/wikidataConnector/ids";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/** Debounce before firing the hover metadata fetch (skips flick-through hovers). */
const HOVER_METADATA_DEBOUNCE_MS = 250;

/** A label that is missing or is still a bare Wikidata QID/PID (e.g. "Q1690549"). */
const isBareId = (label: string | undefined): boolean =>
  Boolean(label && isWikidataId(label));

/**
 * True when the label is missing/empty, still a bare QID/PID, or the description is
 * absent, i.e. the scene isn't yet showing a real name + description.
 */
export const needsMetadata = (attrs: {
  label?: string;
  description?: unknown;
}): boolean => {
  const label = typeof attrs.label === "string" ? attrs.label.trim() : "";
  if (label.length === 0 || isBareId(label)) return true;
  return (
    typeof attrs.description !== "string" || attrs.description.trim().length === 0
  );
};

/**
 * On single-node hover, lazily fetches label + description from the owning connector so
 * the scene shows a real name (never a bare QID). Pure attribute enrichment outside the
 * single-lever (Scene Queries) invariant: never touches namedQueryStore or labelStore.
 */
export const useHoverMetadata = () => {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const cancelPending = () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
    };

    const enrich = async (nodeId: string, controller: AbortController) => {
      const brain = useGraphStore.getState().brain;
      if (!brain.graph.hasNode(nodeId)) return;

      const attrs = brain.graph.getNodeAttributes(nodeId) as BrainNodeAttributes;
      const currentLabel =
        typeof attrs.label === "string" ? attrs.label : undefined;
      const currentDescription = attrs.properties?.description;
      if (!needsMetadata({ label: currentLabel, description: currentDescription })) {
        return;
      }

      const connector = connectorForNode(brain, nodeId);
      if (!connector?.resolveNodeMetadata) return;

      const meta = await connector.resolveNodeMetadata(nodeId, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || !meta) return;

      // Re-read live attrs: the node may have changed while the fetch was in flight.
      if (!brain.graph.hasNode(nodeId)) return;
      const liveAttrs = brain.graph.getNodeAttributes(nodeId) as BrainNodeAttributes;
      const liveLabel =
        typeof liveAttrs.label === "string" ? liveAttrs.label : undefined;

      const patch: Partial<BrainNodeAttributes> = {};

      // Owner headline: upgrade the label ONLY when we have a real name AND the
      // current label is missing or a bare QID. Never overwrite a good label,
      // and never write a QID back into `label`.
      const resolvedLabel =
        typeof meta.label === "string" ? meta.label.trim() : "";
      if (
        resolvedLabel.length > 0 &&
        !isBareId(resolvedLabel) &&
        (!liveLabel || liveLabel.trim().length === 0 || isBareId(liveLabel))
      ) {
        patch.label = resolvedLabel;
      }

      const resolvedDescription =
        typeof meta.description === "string" ? meta.description.trim() : "";
      if (resolvedDescription.length > 0) {
        // `description` lives under node `properties` (matching createNode's
        // extraProperties.description). updateNode shallow-merges, so we spread
        // the existing properties to avoid clobbering wikidataId/sourceId/etc.
        patch.properties = {
          ...(liveAttrs.properties ?? {}),
          description: resolvedDescription,
        };
      }

      if (Object.keys(patch).length === 0) return;
      useGraphStore.getState().updateNodeAttributes(nodeId, patch);
    };

    const scheduleFor = (nodeId: string) => {
      cancelPending();
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        const controller = new AbortController();
        abortRef.current = controller;
        void enrich(nodeId, controller).finally(() => {
          if (abortRef.current === controller) abortRef.current = null;
        });
      }, HOVER_METADATA_DEBOUNCE_MS);
    };

    const handleHover = (hoveredNodeIds: Set<string>) => {
      // Act only on a single-node hover; multi-select / hover-out cancels.
      if (hoveredNodeIds.size !== 1) {
        cancelPending();
        return;
      }
      const [nodeId] = hoveredNodeIds;
      scheduleFor(nodeId);
    };

    // Prime from current state, then react to hover changes.
    handleHover(useHoverStore.getState().hoveredNodeIds);
    const unsubscribe = useHoverStore.subscribe((state, prevState) => {
      if (state.hoveredNodeIds === prevState.hoveredNodeIds) return;
      handleHover(state.hoveredNodeIds);
    });

    return () => {
      unsubscribe();
      cancelPending();
    };
  }, []);
};
