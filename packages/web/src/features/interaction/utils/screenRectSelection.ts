import { Vector3, type Camera, type Vector3Like } from "three";

/** A point in the same 2D coordinate space the pointer intents use (clientX/clientY px). */
export interface PixelPoint {
  x: number;
  y: number;
}

/** An axis-aligned, normalized screen rect (min ≤ max on both axes). */
export interface ScreenRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Projects a world position into screen space, or `null` if it can't be shown. */
export type WorldProjector = (world: Vector3Like) => PixelPoint | null;

/**
 * Normalize two drag endpoints into a positive-size rect, handling backwards drags
 * (up-left) by min/max-ing components so the box is well-formed regardless of start corner.
 */
export const screenRectFromPoints = (a: PixelPoint, b: PixelPoint): ScreenRect => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
});

/** Inclusive-edge hit test: a point sitting exactly on the border counts as inside. */
export const rectContainsPoint = (rect: ScreenRect, point: PixelPoint): boolean =>
  point.x >= rect.minX &&
  point.x <= rect.maxX &&
  point.y >= rect.minY &&
  point.y <= rect.maxY;

/**
 * O(n) over candidate ids: project each to screen space, keep those inside `rect`.
 * Fine at typical scene sizes (77-5k nodes, no GPU picking); a lasso/polygon selection
 * would slot in by swapping `rectContainsPoint` for a point-in-polygon test.
 */
export const nodesInScreenRect = (
  rect: ScreenRect,
  candidateIds: Iterable<string>,
  readWorldPosition: (id: string) => Vector3Like | null,
  project: WorldProjector,
): string[] => {
  const hits: string[] = [];
  for (const id of candidateIds) {
    const world = readWorldPosition(id);
    if (!world) continue;
    const screen = project(world);
    if (!screen) continue; // behind the camera / not projectable
    if (rectContainsPoint(rect, screen)) hits.push(id);
  }
  return hits;
};

const projectionScratch = new Vector3();

/**
 * World to client-space pixels, matching the pointer intents' `clientX/clientY` and the
 * marquee/long-press overlays' positioning convention. Returns null when behind the
 * camera or beyond the far plane so it can't spuriously rect-hit.
 */
export const projectWorldToClient = (
  camera: Camera,
  element: HTMLElement,
  world: Vector3Like,
): PixelPoint | null => {
  projectionScratch
    .set(Number(world.x), Number(world.y), Number(world.z))
    .project(camera);
  if (projectionScratch.z > 1) return null;
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + (projectionScratch.x * 0.5 + 0.5) * rect.width,
    y: rect.top + (-projectionScratch.y * 0.5 + 0.5) * rect.height,
  };
};
