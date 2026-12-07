import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import type { PerspectiveCamera } from "three";

import { resolveCameraDistanceLimits } from "@/features/scene/camera/cameraDistanceLimits";
import { maxDistanceForRadius } from "@/features/scene/camera/maxDistanceForRadius";
import { noteZoomLimitApplied } from "@/features/scene/camera/zoomLimitFrames";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

// Re-derive the maxDistance target on a structural change (projection structureVersion
// bump) OR once the live bounding-sphere radius has drifted more than this fraction away
// from the radius the current target was computed from.
//
// structureVersion bumps synchronously with node/edge add/remove/clear
// (projectionMutationUtils.ts, projectionLifecycle.ts), but bounds.radius is only
// refreshed ~every 100ms from async simulation-worker positions (useNodeStatsFrame.ts).
// Sampling radius in the SAME tick as a version bump can catch a stale (pre-change)
// value — recomputing only on that one tick would then lock onto it: after a hide/filter
// the old larger radius sticks (the F08 bug returns) and after growth the old smaller
// radius sticks (can't zoom out far enough to see the new nodes). The hysteresis re-check
// lets a late-arriving post-change radius correct the ceiling on a later frame, while
// staying under the threshold for ordinary physics-settling jitter so the ceiling doesn't
// jitter mid-interaction.
const RADIUS_DRIFT_HYSTERESIS = 0.1;

const radiusHasDrifted = (lastRadiusUsed: number, liveRadius: number): boolean =>
    Math.abs(liveRadius - lastRadiusUsed) / Math.max(lastRadiusUsed, 1) > RADIUS_DRIFT_HYSTERESIS;

// Frame-rate-independent ease (exponential decay against useFrame's delta, same shape as
// the delta-based smoothing in useCameraNudge.ts) used to bring controls.maxDistance down
// to a shrunk target gradually instead of snapping in one frame (a hard snap can yank the
// camera inward the instant the ceiling drops). Growth is applied immediately — widening
// the ceiling never dislodges the camera. Once within SNAP_EPSILON, settle exactly on the
// target rather than crawling toward it asymptotically forever. MAX_DELTA_S caps a single
// step (e.g. after a dropped/backgrounded frame) the same way useCameraNudge clamps its
// dtMs, so a long stall can't jump the ceiling in one leap either.
const MAX_DISTANCE_SHRINK_RATE = 8; // 1/s
const MAX_DISTANCE_SNAP_EPSILON = 1;
const MAX_DISTANCE_MAX_DELTA_S = 0.05;

const stepMaxDistanceToward = (current: number, target: number, delta: number): number => {
    if (target >= current) return target;
    const safeDelta = Math.min(Math.max(delta, 0), MAX_DISTANCE_MAX_DELTA_S);
    const eased = target + (current - target) * Math.exp(-MAX_DISTANCE_SHRINK_RATE * safeDelta);
    return eased - target <= MAX_DISTANCE_SNAP_EPSILON ? target : eased;
};

// Dynamically adjusts CameraControls constraints based on the graph's volume and current orbit target; runs every frame to stay in sync with node stats updates.
export const useCameraConstraints = () => {
    const { nodeStatsRef } = useGraphRenderRuntime();
    const { projectionRef } = useGraphProjectionRuntime();
    const cameraControlsRef = useCameraControlsStore((s) => s.cameraControlsRef);
    const orbitTarget = useCameraControlsStore((s) => s.orbitTarget);
    const camera = useThree((state) => state.camera);

    const lastStructureVersionRef = useRef(-1);
    const lastRadiusUsedRef = useRef(100);
    const lastAspectRef = useRef(1);
    const targetMaxDistanceRef = useRef(maxDistanceForRadius(100));
    const smoothedMaxDistanceRef = useRef(targetMaxDistanceRef.current);

    useFrame((_state, delta) => {
        const controls = cameraControlsRef?.current;
        if (!controls) return;

        const isPerspective = (camera as PerspectiveCamera).isPerspectiveCamera;

        // The zoom-out ceiling follows the graph's size in BOTH lenses (the
        // orthographic lens used to zoom out without limit).
        const liveRadius = nodeStatsRef.current.bounds.radius || 100;
        const isFirstRun = lastStructureVersionRef.current === -1;
        const structureVersion = projectionRef.current.structureVersion;
        const structureChanged = structureVersion !== lastStructureVersionRef.current;
        // A portrait canvas needs the camera further out to show the same graph.
        // camera-controls always drives a perspective camera, in either lens (`fitCameraToGraph`).
        const controlsAspect = (controls.camera as PerspectiveCamera | undefined)?.aspect;
        const aspect = typeof controlsAspect === "number" && controlsAspect > 0 ? controlsAspect : 1;
        const aspectChanged = aspect !== lastAspectRef.current;

        if (isFirstRun || structureChanged || aspectChanged || radiusHasDrifted(lastRadiusUsedRef.current, liveRadius)) {
            lastStructureVersionRef.current = structureVersion;
            lastRadiusUsedRef.current = liveRadius;
            lastAspectRef.current = aspect;
            targetMaxDistanceRef.current = maxDistanceForRadius(liveRadius, aspect);
            // Snap on the very first frame instead of easing from the
            // placeholder default — there is no prior camera state to protect yet.
            if (isFirstRun) {
                smoothedMaxDistanceRef.current = targetMaxDistanceRef.current;
            }
        }

        smoothedMaxDistanceRef.current = stepMaxDistanceToward(
            smoothedMaxDistanceRef.current,
            targetMaxDistanceRef.current,
            delta
        );

        // One zoom range for both lenses (camera-feel pass): a floor so a zoom
        // never collapses onto the orbit pivot (in the orthographic lens the
        // pivot distance IS the zoom), a perspective close-up for a focused
        // node, and task 09's proportional relaxation for a framed region.
        // See `resolveCameraDistanceLimits`.
        const limits = resolveCameraDistanceLimits({
            isPerspective,
            orbitTarget,
            maxDistance: smoothedMaxDistanceRef.current,
        });
        controls.minDistance = limits.minDistance;
        controls.maxDistance = limits.maxDistance;
        // An arrival waiting on this limit counts its wait in these frames (`zoomLimitFrames.ts`).
        noteZoomLimitApplied();
    });
};
