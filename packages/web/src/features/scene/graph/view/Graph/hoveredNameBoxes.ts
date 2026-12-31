import { type Camera, type Matrix4, Vector3 } from "three";

/** A screen box in canvas CSS pixels (y down), or a label-local one in world units (y up). */
export interface NameBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Where each hovered node's name sits on screen (#224): its label and, when it has one, the
 * full-name pill under it. A numbered name (an Ask answer's list) counts too, hovered or not.
 * Written by `LabelDescriptionPill`, read by
 * the territory layer so no Group name draws across it. A plain module map, read in frame loops.
 */
const boxes = new Map<string, NameBox>();

export const hoveredNameBoxes = (): ReadonlyMap<string, NameBox> => boxes;

/** Record a hovered node's name box, or drop it (`null`). True when what is recorded changed. */
export const setHoveredNameBox = (nodeId: string, box: NameBox | null): boolean => {
  if (box === null) return boxes.delete(nodeId);
  const previous = boxes.get(nodeId);
  if (
    previous &&
    Math.abs(previous.x0 - box.x0) < 0.5 &&
    Math.abs(previous.x1 - box.x1) < 0.5 &&
    Math.abs(previous.y0 - box.y0) < 0.5 &&
    Math.abs(previous.y1 - box.y1) < 0.5
  ) {
    return false;
  }
  boxes.set(nodeId, box);
  return true;
};

const corner = new Vector3();

/** A label-local box (world units, y up) on screen, in canvas pixels; null when it is behind the camera. */
export const projectScreenBox = (
  matrixWorld: Matrix4,
  camera: Camera,
  size: { width: number; height: number },
  local: NameBox,
): NameBox | null => {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const x of [local.x0, local.x1]) {
    for (const y of [local.y0, local.y1]) {
      corner.set(x, y, 0).applyMatrix4(matrixWorld).project(camera);
      if (corner.z < -1 || corner.z > 1) return null;
      const px = ((corner.x + 1) / 2) * size.width;
      const py = ((1 - corner.y) / 2) * size.height;
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
    }
  }
  return { x0, x1, y0, y1 };
};
