import type { Sphere } from "three";

/**
 * The smallest sphere any camera frame may fit, in world units.
 *
 * Without a floor, a one-node result (or two nodes sitting on top of each
 * other) is a near-zero sphere, and fitting it flies the camera almost into
 * the node: it fills the screen and every bit of context is lost.
 *
 * Why 150: the built-in layouts settle directly linked nodes about 190 to 270
 * units apart (the link force `distance` in `simulation/domain/presets.ts`).
 * A 150-unit sphere spans about one link length plus a margin, so a lone node
 * is framed the way it would be if it had a neighbour: at the default 35°
 * lens the camera sits about 500 units out and a default-size node reads as
 * a clear dot (7 to 10 percent of the viewport height), not a disc.
 * `useCameraConstraints` keeps `maxDistance` at 400 or more
 * (`maxDistanceForRadius`), so in a tiny scene the fit may stop a little
 * short of 500, which still leaves the node small with room around it.
 */
export const FRAMING_RADIUS_FLOOR = 150;

/**
 * A framed sphere is at least this many times the largest framed node's
 * rendered radius, so a big hub (which renders several times the size of a
 * leaf) still reads as one node in its surroundings rather than filling the
 * frame. With `getNodePickRadius` as the size proxy, a typical leaf stays
 * under the floor and only hubs push past it.
 */
export const NODE_RADIUS_FRAMING_MULTIPLIER = 8;

/**
 * A framed sphere is at least this fraction of the whole scene's bounding
 * radius, so in a large graph a single node or a tight cluster is framed with
 * some of the surrounding graph in view. Small enough that a small result in
 * a big graph still frames much closer than a full Fit does.
 */
export const SCENE_RADIUS_FRAMING_FRACTION = 0.1;

/** Scene measurements the minimum framing radius scales with (world units). */
export interface FramingScale {
  /** Largest rendered radius among the nodes being framed; 0 when unknown. */
  readonly nodeVisualRadius: number;
  /** Bounding radius of every node in the scene right now; 0 when unknown. */
  readonly sceneRadius: number;
}

const usable = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;

/**
 * The smallest radius a camera frame may fit for this scene: the floor, a
 * multiple of the framed node's size, or a fraction of the scene's size,
 * whichever is largest. Pure; unknown or invalid scale inputs just fall back
 * to the floor.
 */
export const minimumFramingRadius = (scale?: Partial<FramingScale>): number =>
  Math.max(
    FRAMING_RADIUS_FLOOR,
    NODE_RADIUS_FRAMING_MULTIPLIER * usable(scale?.nodeVisualRadius),
    SCENE_RADIUS_FRAMING_FRACTION * usable(scale?.sceneRadius)
  );

/**
 * THE shared framing clamp. Every camera frame goes through it before it
 * reaches the camera: `boundingSphereForNodeIds` (result framing, timeline
 * block framing, double-click on a node or on empty space, via
 * `CameraFocusHandler`), `CameraFocusHandler`'s bare-point focus, and the Fit
 * button (`fitCameraToGraph`). Raises `sphere.radius` to
 * `minimumFramingRadius(scale)` in place and never shrinks it or moves its
 * center. Returns the same sphere.
 */
export const clampFramingSphere = (sphere: Sphere, scale?: Partial<FramingScale>): Sphere => {
  const minimum = minimumFramingRadius(scale);
  if (!(sphere.radius >= minimum)) sphere.radius = minimum;
  return sphere;
};
