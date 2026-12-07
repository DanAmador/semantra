import { Sphere, Vector3, type Vector3Like } from "three";

import type { AllIntents, CameraFocusIntent } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import {
  boundingSphereForNodeIds,
  type NodePositionLookup,
} from "@/features/scene/camera/boundingSphereForNodeIds";
import { clampFramingSphere, type FramingScale } from "@/features/scene/camera/framingRadius";
import { readFramingScale } from "@/features/scene/camera/framingScale";
import { minDistanceForRegionRadius } from "@/features/scene/camera/regionMinDistance";
import { assertNever } from "@/shared/lib/assertNever";
import type { OrbitTarget } from "@/shared/store/cameraControlsStore";
import type { CameraDirectorApi, FramingInsets } from "@/shared/types/camera";

/**
 * A double-clicked node comes to the centre with this many of its own radii
 * across the half view (the camera fits a sphere of this radius), so it takes
 * about a third of the view's height. The node's radius comes from the framing
 * scale; the controls' own minimum distance still applies.
 */
export const NODE_FOCUS_RADIUS_MULTIPLIER = 3;
/** The sphere radius for a node of unknown size: a default node's radius (about 11) times the multiplier. */
export const NODE_FOCUS_FALLBACK_RADIUS = 33;
/** A tight frame's sphere is this many times the set's own, so the labels at its edge fit. */
export const TIGHT_FRAME_MARGIN = 1.35;

export interface CameraFocusHandlerDeps {
  /** The mounted camera director, or null before `useCameraDirector` has run. */
  getDirector: () => CameraDirectorApi | null;
  /** Live position for a node id (`NodeGpuPool.readPosition` in production). */
  getPosition: NodePositionLookup;
  /** Every node id currently in the scene, for the fit-all ("centroid") target. */
  getAllNodeIds: () => Iterable<string>;
  /** Relaxes/restores `useCameraConstraints`' minDistance for orbiting close to a node. */
  setOrbitTarget: (target: OrbitTarget | null) => void;
  prefersReducedMotion: () => boolean;
  /**
   * What the scene chrome covers right now (#108: the measured docks, the top
   * chrome and the bottom row; production: `readFramingInsets`). Every
   * target frames into the rest of the canvas, so a result, a selection or a
   * double-clicked node never lands under a dock or the chrome. Missing
   * means the whole canvas.
   */
  getFramingInsets?: () => FramingInsets;
  /**
   * Scene measurements for the shared framing clamp (`clampFramingSphere`),
   * given the ids about to be framed: the largest framed node's size and the
   * whole scene's size. Optional; defaults to `readFramingScale`, which reads
   * the simulation store. Tests inject it.
   */
  getFramingScale?: (ids: readonly string[]) => FramingScale;
}

/**
 * Handles `CameraFocusIntent` — double-click fly-to today; task 09 reuses the same
 * seam for query-result and timeline-block framing — by calling
 * `cameraDirector.focusAndFrameSphere`. The bounding sphere always comes from
 * `boundingSphereForNodeIds` over LIVE positions, never a cached/derived radius,
 * so framing always matches what's actually on screen right now.
 *
 * Every target's sphere passes through the shared framing clamp
 * (`clampFramingSphere`, sized by `getFramingScale`) before it reaches the
 * director, so a lone node or a tight cluster is framed with visible context
 * instead of filling the screen. And every target frames into the part of the
 * canvas the chrome leaves free (`getFramingInsets`, #108).
 */
export class CameraFocusHandler implements InteractionHandler {
  constructor(private readonly deps: CameraFocusHandlerDeps) {}

  private framingScale(ids: readonly string[]): FramingScale {
    return (this.deps.getFramingScale ?? readFramingScale)(ids);
  }

  /** The director options every target shares: the lens motion and the free area. */
  private frameOptions(enableTransition: boolean) {
    const insets = this.deps.getFramingInsets?.();
    return insets ? { enableTransition, insets } : { enableTransition };
  }

  canHandle(intent: AllIntents): intent is CameraFocusIntent {
    return intent.type === "cameraFocus";
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "cameraFocus") return false;

    const director = this.deps.getDirector();
    if (!director) return false;

    const enableTransition = !this.deps.prefersReducedMotion();
    const target = intent.target;

    if (target.type === "node") {
      return this.focusNode(director, target.id, enableTransition);
    }
    if (target.type === "centroid") {
      return this.focusAll(director, enableTransition);
    }
    if (target.type === "point") {
      return this.focusPoint(director, target.position, enableTransition);
    }
    if (target.type === "nodes") {
      return this.focusNodes(director, target.ids, enableTransition, target.tight === true);
    }
    return assertNever(target);
  }

  private focusNode(
    director: CameraDirectorApi,
    nodeId: string,
    enableTransition: boolean
  ): boolean {
    const position = this.deps.getPosition(nodeId);
    if (!position) return false;

    // The node alone, close: a sphere sized to the node, never farther than the
    // camera already stands, so a double-click only ever brings the node nearer.
    // (`F` frames a selection through the "nodes" target, with its neighbours.)
    const { nodeVisualRadius } = this.framingScale([nodeId]);
    const radius =
      nodeVisualRadius > 0 ? nodeVisualRadius * NODE_FOCUS_RADIUS_MULTIPLIER : NODE_FOCUS_FALLBACK_RADIUS;
    const sphere = new Sphere(new Vector3(position.x, position.y, position.z), radius);
    const current = director.getControls?.()?.distance;

    this.deps.setOrbitTarget({ kind: "node", nodeId, position });
    void director.focusAndFrameSphere(position, sphere, {
      ...this.frameOptions(enableTransition),
      ...(current !== undefined && Number.isFinite(current) && current > 0 ? { maxDistance: current } : {}),
    });
    return true;
  }

  private focusAll(director: CameraDirectorApi, enableTransition: boolean): boolean {
    const allIds = [...this.deps.getAllNodeIds()];
    const sphere = boundingSphereForNodeIds(
      allIds,
      this.deps.getPosition,
      this.framingScale(allIds)
    );
    if (!sphere) return false;

    this.deps.setOrbitTarget(null);
    void director.focusAndFrameSphere(sphere.center, sphere, this.frameOptions(enableTransition));
    return true;
  }

  /**
   * Frames an explicit set of node ids (task 09: query-result and timeline-block
   * framing). Never anchors the orbit target to a single NODE — like
   * `focusAll`, this is a set-level frame — but unlike `focusAll` it DOES set
   * an orbit target (`kind: "region"`, controller ruling, fix round 2):
   * without one, `useCameraConstraints` clamps `minDistance` to the
   * whole-graph radius, which `fitToSphere` can't dolly closer than even for
   * a small subset of a much bigger graph — exactly the "framing a small
   * node set must be able to get close" bug. Carrying the sphere (not just
   * clearing to `null`) lets the constraint relax proportionately to what's
   * actually being framed (`minDistanceForRegionRadius`), cleared back by a
   * later fit-all.
   *
   * Also passes the SAME value as `minDistanceOverride` (fix round 3 minor):
   * `useCameraConstraints` only applies the relaxed `minDistance` on its own
   * next `useFrame`, which can run AFTER the director's `fitToSphere` has
   * already resolved — especially under reduced motion, where there's no
   * animation to buy time for that frame. The director applies the override
   * synchronously, before `fitToSphere`, so the very first region frame
   * isn't clamped by a stale (larger) `minDistance`.
   */
  private focusNodes(
    director: CameraDirectorApi,
    ids: string[],
    enableTransition: boolean,
    tight = false
  ): boolean {
    const sphere = tight ? this.tightSphere(ids) : boundingSphereForNodeIds(ids, this.deps.getPosition, this.framingScale(ids));
    if (!sphere) return false;

    this.deps.setOrbitTarget({
      kind: "region",
      nodeId: null,
      position: sphere.center,
      radius: sphere.radius,
    });
    void director.focusAndFrameSphere(sphere.center, sphere, {
      ...this.frameOptions(enableTransition),
      minDistanceOverride: minDistanceForRegionRadius(sphere.radius),
    });
    return true;
  }

  /**
   * A set framed tight (the arrow keys' walk): its own bounding sphere with `TIGHT_FRAME_MARGIN`
   * around it, so the labels at its edge stay in view, and never smaller than a focused node's
   * sphere, so one or two nodes are not flown into. Not the shared floor (`clampFramingSphere`).
   */
  private tightSphere(ids: readonly string[]): Sphere | null {
    const points: Vector3[] = [];
    for (const id of ids) {
      const position = this.deps.getPosition(id);
      if (position) points.push(new Vector3(position.x, position.y, position.z));
    }
    if (points.length === 0) return null;
    const sphere = new Sphere().setFromPoints(points);
    const { nodeVisualRadius } = this.framingScale(ids);
    const nodeSphere =
      nodeVisualRadius > 0 ? nodeVisualRadius * NODE_FOCUS_RADIUS_MULTIPLIER : NODE_FOCUS_FALLBACK_RADIUS;
    sphere.radius = Math.max(sphere.radius * TIGHT_FRAME_MARGIN, nodeSphere);
    return sphere;
  }

  private focusPoint(
    director: CameraDirectorApi,
    position: Vector3Like,
    enableTransition: boolean
  ): boolean {
    const sphere = clampFramingSphere(
      new Sphere(new Vector3(position.x, position.y, position.z), 0),
      this.framingScale([])
    );

    this.deps.setOrbitTarget(null);
    void director.focusAndFrameSphere(position, sphere, this.frameOptions(enableTransition));
    return true;
  }
}
