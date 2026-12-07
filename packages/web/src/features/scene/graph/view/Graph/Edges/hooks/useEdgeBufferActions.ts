import { useCallback, useRef } from "react";

import type { EdgeBufferApi } from "./useEdgeBuffers";
import { useEdgeStyles } from "./useEdgeStyles";

import { resolveEndpointId, resolveLinkKey } from "@/entities/brain/lib/forceGraph";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import { EdgeState, edgeStateToShaderIndex } from "@/features/scene/graph/view/Graph/Edges/edgeConstants";
import {
  countGroupPairs,
  countLinksPerNode,
  edgeGroupsOf,
  groupPairKey,
  useEdgeGroupStore,
} from "@/features/scene/graph/view/Graph/Edges/edgeGroups";
import { foldLinkWidthBoost } from "@/features/scene/graph/view/Graph/Edges/foldLinkLook";
import { hubFade } from "@/features/scene/graph/view/Graph/Edges/hubFade";
import { resolveDepartedEdgeState } from "@/features/scene/graph/view/Graph/Edges/utils/edgeState";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import type { LinkObject } from "@/shared/types/graphData";

const HIDDEN_SHADER_STATE = edgeStateToShaderIndex(EdgeState.HIDDEN);


interface UseEdgeBufferActionsArgs {
  bufferApi: EdgeBufferApi;
}

const getNodeIndexForEndpoint = (
  pool: NodeGpuPool,
  endpoint: LinkObject["source"]
): number | null => {
  if (endpoint && typeof endpoint === "object") {
    const candidate = endpoint as { id?: string | number };
    if (candidate.id !== undefined) {
      const idx = pool.getSlot(String(candidate.id));
      return idx === undefined ? null : idx;
    }
  }

  if (endpoint === undefined || endpoint === null) {
    return null;
  }

  const idx = pool.getSlot(String(endpoint));
  return idx === undefined ? null : idx;
};

export const useEdgeBufferActions = ({
  bufferApi,
}: UseEdgeBufferActionsArgs) => {
  const { accumulatorRef } = useGraphVisualRuntime();
  const { projectionRef, removalFades } = useGraphProjectionRuntime();
  const { nodeGpuPoolRef } = useGraphRenderRuntime();
  const { getEdgeState } = useEdgeStyles();
  // The removal ghosts (#75) the last rebuild drew, by edge id. A live link that finds the buffer
  // full takes a ghost's slot instead of growing the buffer, a link back while its ghost is drawn
  // takes the ghost's slot over, restyled, and a ghost whose time is up is let go on its own.
  const fadingLinksRef = useRef(new Map<string, BrainLinkAttributes>());
  // How many links share each pair of Groups, as the last rebuild counted: a link added since
  // reads its lane's crowd from it.
  const pairCountsRef = useRef<ReadonlyMap<number, number>>(new Map());
  // With no Groups, how many links each node is at the end of, counted the same way.
  const nodeCountsRef = useRef<ReadonlyMap<string, number>>(new Map());

  const evictFadingLink = useCallback(() => {
    const ids = fadingLinksRef.current;
    for (const edgeId of ids.keys()) {
      ids.delete(edgeId);
      const index = bufferApi.manager.release(edgeId);
      if (index !== null) {
        bufferApi.hideEdge(index);
        return;
      }
    }
  }, [bufferApi]);

  const upsertEdge = useCallback(
    (link: LinkObject<BrainNodeAttributes, BrainLinkAttributes>, curvature = 0) => {
      const pool = nodeGpuPoolRef.current;
      const sourceIndex = getNodeIndexForEndpoint(pool, link.source);
      const targetIndex = getNodeIndexForEndpoint(pool, link.target);
      if (sourceIndex === null || targetIndex === null) {
        return;
      }

      const manager = bufferApi.manager;
      const fadingIds = fadingLinksRef.current;
      if (
        fadingIds.size > 0 &&
        manager.getActiveEdgeCount() >= manager.getMaxEdges() &&
        manager.getIndex(link) === undefined
      ) {
        evictFadingLink();
      }
      const allocation = manager.allocate(link);
      if (!allocation) {
        return;
      }
      const replacesGhost = fadingIds.delete(allocation.id);

      if (allocation.created) {
        bufferApi.claimSlot(allocation.index);
      }

      bufferApi.setNodeIndices(allocation.index, sourceIndex, targetIndex);
      bufferApi.markNodeIndexAttributes();
      const groups = useEdgeGroupStore.getState().groups;
      const sourceId = resolveEndpointId(link.source);
      const targetId = resolveEndpointId(link.target);
      const ends = groups ? edgeGroupsOf(groups.regionByNode, sourceId, targetId) : { source: 0, target: 0 };
      const weight = groups
        ? (pairCountsRef.current.get(groupPairKey(ends.source, ends.target)) ?? 1)
        : Math.max(
            sourceId === undefined ? 1 : (nodeCountsRef.current.get(sourceId) ?? 1),
            targetId === undefined ? 1 : (nodeCountsRef.current.get(targetId) ?? 1),
          );
      // A fold link is wider for the connections it stands for; any other link is as it was.
      const widthBoost = Math.fround(foldLinkWidthBoost(link));
      const degree = Math.max(
        sourceId === undefined ? 1 : (nodeCountsRef.current.get(sourceId) ?? 1),
        targetId === undefined ? 1 : (nodeCountsRef.current.get(targetId) ?? 1),
      );
      const fade = Math.fround(hubFade(degree));
      const { srcGroups, dstGroups, bundleWeights, widthBoosts, hubFades } = bufferApi.buffers;
      if (
        srcGroups[allocation.index] !== ends.source ||
        dstGroups[allocation.index] !== ends.target ||
        bundleWeights[allocation.index] !== weight ||
        widthBoosts[allocation.index] !== widthBoost ||
        hubFades[allocation.index] !== fade
      ) {
        bufferApi.setGroups(allocation.index, ends.source, ends.target, weight, widthBoost, fade);
        bufferApi.markGroupAttributes();
      }
      if (bufferApi.setRelationSlot(allocation.index, bufferApi.material.relationSlot(link.type))) {
        bufferApi.markRelationAttribute();
      }

      // Visual state + cross-fade are owned by the accumulator (tickEdgeLerps).
      // Only seed the buffer style when the edge is first created/restored;
      // re-stamping it on every attribute update would clobber an in-flight
      // cross-fade with an immediate (transitionStart = 0) write.
      if (allocation.created || replacesGhost) {
        const state = accumulatorRef.current.hasEdgeVisualState(allocation.id)
          ? edgeStateToShaderIndex(accumulatorRef.current.getEdgeVisualState(allocation.id))
          : getEdgeState(link);
        bufferApi.applyStyle(allocation.index, state, state, 0, curvature);
        bufferApi.markStyleAttributes();
      }
      bufferApi.updateDrawRange();
    },
    [accumulatorRef, bufferApi, evictFadingLink, getEdgeState, nodeGpuPoolRef]
  );

  /**
   * Links a removal pass took out (#75), drawn after the Scene's own links as ghosts that cross-fade
   * into hidden on the shader's clock, from when they left. A link whose ends no longer draw (a
   * ghost end let go) is skipped, a live link of the same id wins, and a ghost only takes a free
   * slot: it never grows the buffer, and a live link that finds it full takes a ghost's slot
   * (`evictFadingLink`). Hidden links are not picked.
   */
  const drawFadingLinks = useCallback(() => {
    if (!removalFades?.hasFadingLinks()) return;
    const drawn = fadingLinksRef.current;
    const pool = nodeGpuPoolRef.current;
    const { manager, material } = bufferApi;
    const accumulator = accumulatorRef.current;
    const nowSec = material.uniforms.animTime.value as number;
    let drew = false;
    for (const batch of removalFades.batches) {
      const leftAtSec = nowSec - removalFades.elapsedMs(batch) / 1000;
      for (const link of batch.links) {
        if (manager.getActiveEdgeCount() >= manager.getMaxEdges()) break;
        const key = resolveLinkKey(link);
        if (!removalFades.ownsLink(batch, key)) continue;
        const sourceId = resolveEndpointId(link.source);
        const targetId = resolveEndpointId(link.target);
        const sourceIndex = sourceId === undefined ? undefined : pool.getDrawnSlot(sourceId);
        const targetIndex = targetId === undefined ? undefined : pool.getDrawnSlot(targetId);
        if (sourceIndex === undefined || targetIndex === undefined) continue;
        const allocation = manager.allocate(link);
        if (!allocation?.created) continue;

        const shown = accumulator.hasEdgeVisualState(key) ? accumulator.getEdgeVisualState(key) : null;
        const fromState = edgeStateToShaderIndex(
          shown !== null && shown !== EdgeState.HIDDEN ? shown : resolveDepartedEdgeState(link)
        );
        bufferApi.claimSlot(allocation.index);
        bufferApi.setNodeIndices(allocation.index, sourceIndex, targetIndex);
        bufferApi.setRelationSlot(allocation.index, material.relationSlot(link.type));
        bufferApi.applyStyle(allocation.index, HIDDEN_SHADER_STATE, fromState, leftAtSec, 0);
        drawn.set(allocation.id, link);
        drew = true;
      }
    }
    if (!drew) return;
    bufferApi.markNodeIndexAttributes();
    bufferApi.markRelationAttribute();
    bufferApi.markStyleAttributes();
    bufferApi.updateDrawRange();
  }, [accumulatorRef, bufferApi, nodeGpuPoolRef, removalFades]);

  /**
   * Lets go of the ghost links whose time is up (#75): the ones no longer fading, and the ones an
   * end of which no longer draws (its ghost slot was let go, and the next node may take it). Only
   * their buffer slots are released and hidden; the Scene's own links stay as they are, so a fade
   * running out costs no rebuild.
   */
  const releaseFadedLinks = useCallback(() => {
    const drawn = fadingLinksRef.current;
    if (drawn.size === 0) return;
    const pool = nodeGpuPoolRef.current;
    let released = false;
    // Deleting the entry being visited is safe in a Map iteration.
    for (const [edgeId, link] of drawn) {
      if (removalFades?.isFadingLink(edgeId)) {
        const sourceId = resolveEndpointId(link.source);
        const targetId = resolveEndpointId(link.target);
        if (
          sourceId !== undefined &&
          targetId !== undefined &&
          pool.getDrawnSlot(sourceId) !== undefined &&
          pool.getDrawnSlot(targetId) !== undefined
        ) {
          continue;
        }
      }
      drawn.delete(edgeId);
      const index = bufferApi.manager.release(edgeId);
      if (index === null) continue;
      bufferApi.hideEdge(index);
      released = true;
    }
    if (!released) return;
    bufferApi.markStyleAttributes();
    bufferApi.markNodeIndexAttributes();
    bufferApi.updateDrawRange();
  }, [bufferApi, nodeGpuPoolRef, removalFades]);

  const rebuildEdges = useCallback(() => {
    bufferApi.manager.clear();
    bufferApi.clearBuffers();
    fadingLinksRef.current.clear();
    const links = projectionRef.current.links as LinkObject<
      BrainNodeAttributes,
      BrainLinkAttributes
    >[];
    const groups = useEdgeGroupStore.getState().groups;
    pairCountsRef.current = groups ? countGroupPairs(groups.regionByNode, links) : new Map();
    nodeCountsRef.current = countLinksPerNode(links);
    links.forEach((link) => {
      upsertEdge(link, 0);
    });
    drawFadingLinks();
  }, [bufferApi, drawFadingLinks, projectionRef, upsertEdge]);

  const removeEdgeFromBuffers = useCallback(
    (edgeKey: string, fallbackId?: string) => {
      const removed = bufferApi.manager.release(edgeKey);
      if (removed !== null) {
        bufferApi.hideEdge(removed);
        bufferApi.markStyleAttributes();
        bufferApi.markNodeIndexAttributes();
        bufferApi.updateDrawRange();
        return true;
      }

      if (fallbackId) {
        const fallbackRemoved = bufferApi.manager.release(fallbackId);
        if (fallbackRemoved !== null) {
          bufferApi.hideEdge(fallbackRemoved);
          bufferApi.markStyleAttributes();
          bufferApi.markNodeIndexAttributes();
          bufferApi.updateDrawRange();
          return true;
        }
      }

      return false;
    },
    [bufferApi]
  );

  return {
    upsertEdge,
    rebuildEdges,
    releaseFadedLinks,
    removeEdgeFromBuffers,
  };
};
