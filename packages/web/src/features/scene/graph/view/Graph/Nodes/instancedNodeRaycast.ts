import type { Intersection, InstancedMesh, Raycaster, Vector3Like } from "three";
import { Vector3 } from "three";

import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { NODE_HOVER_TARGET_RADIUS } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { computeDegreeScale, countScale, foldHubScale, visualEdgeCount } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";
import { worldUnitsPerPixel } from "@/features/scene/graph/view/Graph/Nodes/screenRadiusFloor";
import { getHost } from "@/shared/host/currentHost";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

const tmpPosition = new Vector3();
const tmpClosestPoint = new Vector3();
const tmpToNode = new Vector3();

export interface PickableNodePosition {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface PickNearestNodeOnRayArgs {
  raycaster: Raycaster;
  nodes: PickableNodePosition[];
}

export interface PickNearestNodeOnRayResult {
  instanceId: number;
  distance: number;
  point: Vector3Like;
}

/** Hit-radius multiplier applied to a node's degree-scale: the hover target's base radius
 * (larger than the small rendered dot, the size the old spheres drew at), padded a little;
 * the degree curve itself is shared via {@link computeDegreeScale}. */
const HIT_RADIUS_BASE = NODE_HOVER_TARGET_RADIUS;
const HIT_RADIUS_PADDING = 1.4;
/** Floor so low-degree nodes stay comfortably clickable. */
const MIN_PICK_RADIUS = 8;

export const getNodePickRadius = (
  node: Pick<SimulationNode, "edgeCount" | "frozenVisualEdgeCount" | "isCollapsed" | "foldMemberCount" | "properties">
) => {
  const edgeCount = visualEdgeCount(node);
  const scale = countScale(node) ?? computeDegreeScale(edgeCount) * foldHubScale(node.foldMemberCount);
  return Math.max(MIN_PICK_RADIUS, scale * HIT_RADIUS_BASE * HIT_RADIUS_PADDING);
};

/**
 * Which node the pointer is on when the ray passes through several hit targets at once (#207):
 * the one whose centre is nearest the cursor on screen, and only between two equally near, the
 * one nearer the camera. The targets are several times the dots they stand for, so in a dense
 * layout they overlap; with "nearest the camera wins" a click on a dot's own centre took the
 * neighbour in front of it three times out of four on the Graphify sample's tree.
 *
 * "Nearest on screen" is the ray's distance from the centre under parallel rays (the orthographic
 * lens), and that distance over the depth under rays from one point (perspective): both are what
 * the eye measures between the cursor and the dot. Squared, since only the order matters.
 */
const cursorDistanceSq = (raycaster: Raycaster, rayToCentreSq: number, distanceAlongRay: number): number => {
  const parallelRays = (raycaster.camera as { isOrthographicCamera?: boolean } | null | undefined)?.isOrthographicCamera === true;
  if (parallelRays) return rayToCentreSq;
  return distanceAlongRay > 0 ? rayToCentreSq / (distanceAlongRay * distanceAlongRay) : Infinity;
};

/** Two cursor distances this close count as equal, and depth decides. */
const CURSOR_TIE = 1e-9;

const isNearerTheCursor = (
  cursorSq: number,
  distanceAlongRay: number,
  bestCursorSq: number,
  bestDistanceAlongRay: number,
): boolean => {
  const tie = CURSOR_TIE * Math.max(1, cursorSq, bestCursorSq);
  if (cursorSq < bestCursorSq - tie) return true;
  if (cursorSq > bestCursorSq + tie) return false;
  return distanceAlongRay < bestDistanceAlongRay;
};

export const pickNearestNodeOnRay = ({
  raycaster,
  nodes,
}: PickNearestNodeOnRayArgs): PickNearestNodeOnRayResult | null => {
  const { ray, near, far } = raycaster;
  let bestIndex = -1;
  let bestCursorSq = Infinity;
  let bestDistanceAlongRay = Infinity;
  let bestPoint: Vector3 | null = null;

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    tmpPosition.set(node.x, node.y, node.z);
    const distanceAlongRay = tmpToNode
      .subVectors(tmpPosition, ray.origin)
      .dot(ray.direction);
    if (distanceAlongRay < near || distanceAlongRay > far) {
      continue;
    }
    tmpClosestPoint.copy(ray.closestPointToPoint(tmpPosition, tmpClosestPoint));

    const radiusSq = node.radius * node.radius;
    const rayToCentreSq = tmpPosition.distanceToSquared(tmpClosestPoint);
    if (rayToCentreSq > radiusSq) {
      continue;
    }

    const cursorSq = cursorDistanceSq(raycaster, rayToCentreSq, distanceAlongRay);
    if (isNearerTheCursor(cursorSq, distanceAlongRay, bestCursorSq, bestDistanceAlongRay)) {
      bestIndex = index;
      bestCursorSq = cursorSq;
      bestDistanceAlongRay = distanceAlongRay;
      bestPoint = tmpClosestPoint.clone();
    }
  }

  if (bestIndex < 0 || !bestPoint) {
    return null;
  }

  return {
    instanceId: bestIndex,
    distance: bestDistanceAlongRay,
    point: bestPoint,
  };
};

interface CreateInstancedNodeRaycastArgs {
  getPool: () => NodeGpuPool;
  getNodeById: (nodeId: string) => SimulationNode | undefined;
  /**
   * The canvas's height in CSS pixels and the smallest radius a target has on screen there
   * (`NODE_PICK_FLOOR_PX`). Far from the camera a node's world-sized target is a pixel or two,
   * too small for a finger; the floor keeps it the size of a fingertip. Without it, world size only.
   */
  getScreenFloor?: () => { viewportHeightPx: number; floorPx: number };
}

export const createInstancedNodeRaycast =
  ({ getPool, getNodeById, getScreenFloor }: CreateInstancedNodeRaycastArgs) =>
  function instancedNodeRaycast(
    this: InstancedMesh,
    raycaster: Raycaster,
    intersects: Intersection[]
  ) {
    const pool = getPool();
    const highWaterMark = pool.getHighWaterMark();
    if (highWaterMark === 0) return;

    const positions = pool.positionData;
    const { ray, near, far } = raycaster;
    let bestSlot = -1;
    let bestCursorSq = Infinity;
    let bestDistanceAlongRay = Infinity;
    let bestPoint: Vector3 | null = null;

    const screenFloor = getScreenFloor?.();
    const focusState = useProjectionFocusStore.getState();
    const isHideMode = focusState.mode === "hide";
    const focusSet = focusState.focusSet;
    // In a host's pane (Obsidian) a member behind a Group's hub is not drawn, so it takes no click.
    const skipsFolded = getHost().preferredLayout === "thin";

    for (let slot = 0; slot < highWaterMark; slot += 1) {
      const nodeId = pool.getNodeIdAtSlot(slot);
      if (!nodeId) continue;

      if (isHideMode && !focusSet.has(nodeId)) {
        continue;
      }

      const node = getNodeById(nodeId);
      if (!node || (skipsFolded && node.foldedInto !== undefined)) continue;

      const offset = slot * 4;
      tmpPosition.set(
        positions[offset] ?? 0,
        positions[offset + 1] ?? 0,
        positions[offset + 2] ?? 0
      );
      const distanceAlongRay = tmpToNode
        .subVectors(tmpPosition, ray.origin)
        .dot(ray.direction);
      if (distanceAlongRay < near || distanceAlongRay > far) {
        continue;
      }
      tmpClosestPoint.copy(ray.closestPointToPoint(tmpPosition, tmpClosestPoint));

      const floorRadius = screenFloor
        ? screenFloor.floorPx *
          (worldUnitsPerPixel(raycaster.camera, distanceAlongRay, screenFloor.viewportHeightPx) ?? 0)
        : 0;
      const radius = Math.max(getNodePickRadius(node), floorRadius);
      const rayToCentreSq = tmpPosition.distanceToSquared(tmpClosestPoint);
      if (rayToCentreSq > radius * radius) {
        continue;
      }

      // Among the targets the ray is inside, the one nearest the cursor wins (`cursorDistanceSq`).
      const cursorSq = cursorDistanceSq(raycaster, rayToCentreSq, distanceAlongRay);
      if (isNearerTheCursor(cursorSq, distanceAlongRay, bestCursorSq, bestDistanceAlongRay)) {
        bestSlot = slot;
        bestCursorSq = cursorSq;
        bestDistanceAlongRay = distanceAlongRay;
        bestPoint = (bestPoint ?? new Vector3()).copy(tmpClosestPoint);
      }
    }

    if (bestSlot < 0 || !bestPoint) return;

    intersects.push({
      distance: bestDistanceAlongRay,
      point: bestPoint,
      object: this,
      instanceId: bestSlot,
    });
  };
