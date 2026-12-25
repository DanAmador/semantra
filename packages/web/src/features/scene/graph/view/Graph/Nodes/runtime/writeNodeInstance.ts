import type { Object3D, Color, InstancedMesh } from "three";

import type { NodeUpdateBatch } from "../../Coordinator/types";
import { NODE_SALIENCE_SCALE_BOOST as SALIENCE_SCALE_BOOST } from "../nodeConstants";
import type { NodeGpuPool } from "../NodeGpuPool";

import { computeDegreeScale, countScale, foldHubScale, visualEdgeCount } from "./computeDegreeScale";
import type { NodePositionReader } from "./nodePositionReader";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import {
  ARRIVAL_FADE_ONLY_MS,
  type ArrivalSprings,
  arrivalGlide,
  arrivalOpacity,
  arrivalScale,
} from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

// Writes one node's matrix/color/opacity/emissive into the instanced mesh and GPU pool buffers; runs once per node per frame, zero allocations (tempObject/tempColor are caller-owned scratch).
export interface WriteNodeInstanceParams {
  node: NodeObject<BrainNodeAttributes>;
  nodeId: string;
  gpuSlot: number;
  pool: NodeGpuPool;
  mesh: InstancedMesh;
  batch: NodeUpdateBatch;
  style: NodeStyle;
  positionReader: NodePositionReader;
  needsMatrixUpdate: boolean;
  needsColorUpdate: boolean;
  getNodeTypeColor: (type: string | null) => string;
  /**
   * Node id to its Group's colour when the Outline Grouping colours nodes (`groupNodeColors.ts`):
   * read before the kind colour, after `batch.colors`. Built once per change, never per frame.
   */
  groupNodeColors?: ReadonlyMap<string, string>;
  /** Scratch Object3D reused across all nodes; never allocate per call. */
  tempObject: Object3D;
  /** Scratch Color reused across all nodes; never allocate per call. */
  tempColor: Color;
  /** Nodes still arriving (`arrivalSprings.ts`): drawn growing, fading in and gliding from an anchor. */
  arrivals?: ArrivalSprings;
}

/** A zero scale makes a singular matrix; this draws nothing just the same. */
const MIN_ARRIVAL_SCALE = 1e-4;

export function writeNodeInstance({
  node,
  nodeId,
  gpuSlot,
  pool,
  mesh,
  batch,
  style,
  positionReader,
  needsMatrixUpdate,
  needsColorUpdate,
  getNodeTypeColor,
  groupNodeColors,
  tempObject,
  tempColor,
  arrivals,
}: WriteNodeInstanceParams): void {
  const edgeCount = visualEdgeCount(node);
  const batchScale = batch.scales.get(nodeId);
  const sizeMultiplier = batchScale ?? style.sizeMultiplier ?? 1;
  const counted = countScale(node);
  // Bounded hub boost layered onto the degree scale; pure buffer write, no React state.
  const salience = node.salience ?? 0;
  const salienceScale = 1 + SALIENCE_SCALE_BOOST * salience;
  let scale =
    sizeMultiplier *
    (counted ?? computeDegreeScale(edgeCount) * salienceScale * foldHubScale(node.foldMemberCount));

  const offset = gpuSlot * 4;
  const bufferIdx = pool.gpuSlotToSimulationIndex[gpuSlot];
  const coords = positionReader.read(bufferIdx);
  // A slot the simulation has not laid out yet keeps what it holds: zero for a new node (a fresh
  // or released slot is cleared), and the last spot of a node that came back while its removal
  // ghost faded (#75), so it shows there at once instead of at the origin.
  let x = coords ? coords[0] : pool.positionData[offset];
  let y = coords ? coords[1] : pool.positionData[offset + 1];
  let z = coords ? coords[2] : pool.positionData[offset + 2];

  // Arriving: the drawn size, opacity and spot ease in; the node's own (the layout's) are untouched.
  let opacityShare = 1;
  const arrival = arrivals?.entry(nodeId);
  if (arrival && arrivals) {
    const elapsed = arrivals.elapsedOf(arrival);
    if (arrival.springs) {
      scale *= Math.max(MIN_ARRIVAL_SCALE, arrivalScale(elapsed));
      opacityShare = arrivalOpacity(elapsed);
      // Only from a laid-out spot: a slot's held value is this glide's own output last frame.
      const anchorSlot = coords && arrival.anchor !== null ? pool.getSlot(arrival.anchor) : undefined;
      if (anchorSlot !== undefined) {
        const glide = arrivalGlide(elapsed);
        const anchorOffset = anchorSlot * 4;
        const ax = pool.positionData[anchorOffset];
        const ay = pool.positionData[anchorOffset + 1];
        const az = pool.positionData[anchorOffset + 2];
        x = ax + (x - ax) * glide;
        y = ay + (y - ay) * glide;
        z = az + (z - az) * glide;
      }
    } else {
      opacityShare = arrivalOpacity(elapsed, ARRIVAL_FADE_ONLY_MS);
    }
  }

  if (needsMatrixUpdate) {
    tempObject.position.set(x, y, z);
    tempObject.scale.setScalar(scale);
    tempObject.updateMatrix();
    mesh.setMatrixAt(gpuSlot, tempObject.matrix);
  }

  if (needsColorUpdate) {
    const batchColor = batch.colors.get(nodeId);
    tempColor.set(batchColor ?? groupNodeColors?.get(nodeId) ?? getNodeTypeColor(node.type ?? null));
    mesh.setColorAt(gpuSlot, tempColor);
  }

  pool.positionData[offset] = x;
  pool.positionData[offset + 1] = y;
  pool.positionData[offset + 2] = z;

  const batchOpacity = batch.opacities.get(nodeId);
  pool.positionData[offset + 3] = (batchOpacity ?? style.opacity ?? 1) * opacityShare;

  const batchEmissive = batch.emissives.get(nodeId);
  pool.emissiveData[offset] = batchEmissive ?? style.emissive ?? 0;
  // The emissive texel's second channel: 1 rings the dot as a stop of a shown path (#236).
  pool.emissiveData[offset + 1] = style.ring ?? 0;
}
