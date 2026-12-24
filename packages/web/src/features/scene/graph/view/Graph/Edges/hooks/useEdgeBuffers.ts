import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
} from "three";

import { BatchedEdgesMaterial } from "../BatchedEdgesMaterial";
import {
  EDGE_CAPACITY_STEP,
  EdgeBufferManager,
  BASE_STRIP_INDICES,
  BASE_STRIP_POSITIONS,
} from "../EdgeBufferManager";
import { EdgeState, edgeStateToShaderIndex } from "../edgeConstants";

/**
 * Each edge is an instance of one shared ribbon (`BASE_STRIP_*`, 42 vertices): what makes it this
 * edge (its ends, state, fade, curve, relation, picking slot) is one value per edge, read by the
 * shader once per instance. Each used to be copied onto all 42 vertices of a ribbon of its own: at
 * 96k edges that was 373 MB of arrays, and a style change uploaded 107 MB.
 */
interface EdgeBuffers {
  startIndices: Float32Array;
  endIndices: Float32Array;
  states: Float32Array;
  prevStates: Float32Array;
  transitionStarts: Float32Array;
  curvatures: Float32Array;
  slotIndices: Float32Array;
  /** Each link's slot in the material's relation tables (0: no look of its own). */
  relationSlots: Float32Array;
  /** The Group at each end (1-based, 0 in none), and how many links share the pair. */
  srcGroups: Float32Array;
  dstGroups: Float32Array;
  bundleWeights: Float32Array;
  /**
   * How much wider than normal a fold link draws for the connections it stands for (`foldLinkLook.ts`),
   * 0 for every other link: zero is the default, so a slot nothing wrote reads as a normal link.
   */
  widthBoosts: Float32Array;
  /** `hubFade(degree)` of each link. */
  hubFades: Float32Array;
}

/** The attributes the shader reads, by name, and the array behind each. */
const ATTRIBUTES = {
  startIndex: "startIndices",
  endIndex: "endIndices",
  state: "states",
  prevState: "prevStates",
  transitionStart: "transitionStarts",
  curvature: "curvatures",
  slotIndex: "slotIndices",
  relationSlot: "relationSlots",
  srcGroup: "srcGroups",
  dstGroup: "dstGroups",
  bundleWeight: "bundleWeights",
  widthBoost: "widthBoosts",
  hubFade: "hubFades",
} as const satisfies Record<string, keyof EdgeBuffers>;

type AttributeName = keyof typeof ATTRIBUTES;

/** Attributes written together, so marked together. */
const GROUPS = {
  style: ["state", "prevState", "transitionStart", "curvature"],
  nodeIndex: ["startIndex", "endIndex"],
  relation: ["relationSlot"],
  groups: ["srcGroup", "dstGroup", "bundleWeight", "widthBoost", "hubFade"],
  slot: ["slotIndex"],
} as const satisfies Record<string, readonly AttributeName[]>;

type Group = keyof typeof GROUPS;

/** The edges written in a group since it was last marked, so a mark uploads only them. */
interface DirtySpan {
  min: number;
  max: number;
}

export interface EdgeBufferApi {
  manager: EdgeBufferManager;
  material: BatchedEdgesMaterial;
  buffers: EdgeBuffers;
  /** The shared ribbon, drawn once per edge slot in use. */
  geometry: InstancedBufferGeometry;
  markStyleAttributes: () => void;
  markRelationAttribute: () => void;
  markGroupAttributes: () => void;
  markNodeIndexAttributes: () => void;
  updateDrawRange: () => void;
  /** Takes a slot for an edge: its picking id. */
  claimSlot: (edgeIndex: number) => void;
  applyStyle: (
    edgeIndex: number,
    state: number,
    prevState: number,
    transitionStart: number,
    curvature: number
  ) => void;
  setNodeIndices: (edgeIndex: number, sourceIndex: number, targetIndex: number) => void;
  /**
   * Writes a link's relation slot, and says whether it changed: the caller marks the attribute
   * (`markRelationAttribute`) only then, so a link's attribute update uploads nothing new.
   */
  setRelationSlot: (edgeIndex: number, slot: number) => boolean;
  /**
   * Writes the Groups at a link's ends, its lane's crowd and (a fold link) its extra width;
   * `markGroupAttributes` uploads them.
   */
  setGroups: (edgeIndex: number, source: number, target: number, weight: number, widthBoost?: number, hubFade?: number) => void;
  hideEdge: (edgeIndex: number) => void;
  clearBuffers: () => void;
}

const createGeometry = (buffers: EdgeBuffers): InstancedBufferGeometry => {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(BASE_STRIP_POSITIONS, 3));
  geometry.setIndex(new BufferAttribute(BASE_STRIP_INDICES, 1));
  for (const [name, key] of Object.entries(ATTRIBUTES)) {
    geometry.setAttribute(name, new InstancedBufferAttribute(buffers[key], 1).setUsage(DynamicDrawUsage));
  }
  geometry.instanceCount = 0;
  return geometry;
};

export const useEdgeBuffers = (maxEdges = EDGE_CAPACITY_STEP, onOverflow?: (full: number) => void): EdgeBufferApi => {
  // Read through a ref so a new callback never rebuilds the buffers.
  const onOverflowRef = useRef(onOverflow);
  onOverflowRef.current = onOverflow;
  const manager = useMemo(() => new EdgeBufferManager(maxEdges, (full) => onOverflowRef.current?.(full)), [maxEdges]);
  const material = useMemo(() => new BatchedEdgesMaterial(), []);

  const buffers = useMemo<EdgeBuffers>(
    () => ({
      startIndices: new Float32Array(maxEdges),
      endIndices: new Float32Array(maxEdges),
      states: new Float32Array(maxEdges),
      prevStates: new Float32Array(maxEdges),
      transitionStarts: new Float32Array(maxEdges),
      curvatures: new Float32Array(maxEdges),
      slotIndices: new Float32Array(maxEdges),
      relationSlots: new Float32Array(maxEdges),
      srcGroups: new Float32Array(maxEdges),
      dstGroups: new Float32Array(maxEdges),
      bundleWeights: new Float32Array(maxEdges),
      widthBoosts: new Float32Array(maxEdges),
      hubFades: new Float32Array(maxEdges).fill(1),
    }),
    [maxEdges]
  );
  const geometry = useMemo(() => createGeometry(buffers), [buffers]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const dirty = useMemo<Record<Group, DirtySpan>>(
    () => ({
      style: { min: Infinity, max: -1 },
      nodeIndex: { min: Infinity, max: -1 },
      relation: { min: Infinity, max: -1 },
      groups: { min: Infinity, max: -1 },
      slot: { min: Infinity, max: -1 },
    }),
    [geometry]
  );

  const touch = useCallback(
    (group: Group, edgeIndex: number) => {
      const span = dirty[group];
      if (edgeIndex < span.min) span.min = edgeIndex;
      if (edgeIndex > span.max) span.max = edgeIndex;
    },
    [dirty]
  );

  /**
   * Flags a group's attributes for upload: only the edges written since the last mark, or the
   * whole attribute when nothing was written through this API (a caller asking for a re-upload).
   */
  const mark = useCallback(
    (group: Group) => {
      const span = dirty[group];
      for (const name of GROUPS[group]) {
        const attribute = geometry.getAttribute(name) as InstancedBufferAttribute;
        if (span.max >= span.min) {
          // A rebuild marks edge after edge: grow the last range rather than queue 96k of them.
          const last = attribute.updateRanges[attribute.updateRanges.length - 1];
          if (last && span.min <= last.start + last.count && span.max >= last.start - 1) {
            const end = Math.max(last.start + last.count, span.max + 1);
            last.start = Math.min(last.start, span.min);
            last.count = end - last.start;
          } else {
            attribute.addUpdateRange(span.min, span.max - span.min + 1);
          }
        } else {
          attribute.clearUpdateRanges();
        }
        attribute.needsUpdate = true;
      }
      span.min = Infinity;
      span.max = -1;
    },
    [dirty, geometry]
  );

  const markStyleAttributes = useCallback(() => mark("style"), [mark]);
  const markRelationAttribute = useCallback(() => mark("relation"), [mark]);
  const markGroupAttributes = useCallback(() => mark("groups"), [mark]);
  const markNodeIndexAttributes = useCallback(() => mark("nodeIndex"), [mark]);

  // Every slot up to the highest in use: a released slot below it is hidden, not skipped.
  const updateDrawRange = useCallback(() => {
    geometry.instanceCount = manager.getHighWaterMark();
  }, [geometry, manager]);

  const claimSlot = useCallback(
    (edgeIndex: number) => {
      // 1-indexed so 0 can be the "no edge" sentinel in the picking pass.
      buffers.slotIndices[edgeIndex] = edgeIndex + 1;
      touch("slot", edgeIndex);
      mark("slot");
    },
    [buffers, mark, touch]
  );

  const applyStyle = useCallback(
    (
      edgeIndex: number,
      state: number,
      prevState: number,
      transitionStart: number,
      curvature: number
    ) => {
      buffers.states[edgeIndex] = state;
      buffers.prevStates[edgeIndex] = prevState;
      buffers.transitionStarts[edgeIndex] = transitionStart;
      buffers.curvatures[edgeIndex] = curvature;
      touch("style", edgeIndex);
    },
    [buffers, touch]
  );

  const setNodeIndices = useCallback(
    (edgeIndex: number, sourceIndex: number, targetIndex: number) => {
      buffers.startIndices[edgeIndex] = sourceIndex;
      buffers.endIndices[edgeIndex] = targetIndex;
      touch("nodeIndex", edgeIndex);
    },
    [buffers, touch]
  );

  const setRelationSlot = useCallback(
    (edgeIndex: number, slot: number) => {
      if (buffers.relationSlots[edgeIndex] === slot) return false;
      buffers.relationSlots[edgeIndex] = slot;
      touch("relation", edgeIndex);
      return true;
    },
    [buffers, touch]
  );

  const setGroups = useCallback(
    (edgeIndex: number, source: number, target: number, weight: number, widthBoost = 0, hubFade = 1) => {
      buffers.srcGroups[edgeIndex] = source;
      buffers.dstGroups[edgeIndex] = target;
      buffers.bundleWeights[edgeIndex] = weight;
      buffers.widthBoosts[edgeIndex] = widthBoost;
      buffers.hubFades[edgeIndex] = hubFade;
      touch("groups", edgeIndex);
    },
    [buffers, touch]
  );

  const hideEdge = useCallback(
    (edgeIndex: number) => {
      const hidden = edgeStateToShaderIndex(EdgeState.HIDDEN);
      // Seed prev = current so the slot reads as a settled hidden edge (no fade).
      applyStyle(edgeIndex, hidden, hidden, 0, 0);
      setNodeIndices(edgeIndex, 0, 0);
      buffers.relationSlots[edgeIndex] = 0;
      touch("relation", edgeIndex);
      setGroups(edgeIndex, 0, 0, 0);
    },
    [applyStyle, buffers, setGroups, setNodeIndices, touch]
  );

  const clearBuffers = useCallback(() => {
    for (const key of Object.values(ATTRIBUTES)) buffers[key].fill(0);
    for (const group of Object.keys(GROUPS) as Group[]) {
      dirty[group].min = Infinity;
      dirty[group].max = -1;
      mark(group);
    }
  }, [buffers, dirty, mark]);

  return {
    manager,
    material,
    buffers,
    geometry,
    markStyleAttributes,
    markRelationAttribute,
    markGroupAttributes,
    markNodeIndexAttributes,
    updateDrawRange,
    claimSlot,
    applyStyle,
    setNodeIndices,
    setRelationSlot,
    setGroups,
    hideEdge,
    clearBuffers,
  };
};
