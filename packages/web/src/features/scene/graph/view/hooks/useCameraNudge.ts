import { SpringValue, type SpringConfig } from "@react-spring/core";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector3, type OrthographicCamera } from "three";

import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { usePoolStore } from "@/features/scene/graph/view/poolStore";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";

const DEFAULT_DEADZONE_NDC = 0.22;
const DEFAULT_NUDGE_STRENGTH = 0.018;
const ZOOM_FRAME_RATIO = 1.0;
const ACTIVE_BLEND_MULTIPLIER = 0.2;
const NUDGE_COOLDOWN_MS = 2000;
const SPRING_POOL_KEY = "spring";
const SPRING_EPSILON = 1e-3;
const NUDGE_SPRING_CONFIG: SpringConfig = {
  tension: 40,
  friction: 28,
  clamp: true,
};

export const useCameraNudge = () => {
  const camera = useThree((state) => state.camera);
  const { projectionRef } = useGraphProjectionRuntime();
  const { nodeStatsRef } = useGraphRenderRuntime();
  const cameraMode = useCameraControlsStore((state) => state.cameraMode);
  const cameraControlsActive = useCameraControlsStore((state) => state.cameraControlsActive);
  const cameraControlsEnabled = useCameraControlsStore((state) => state.cameraControlsEnabled);
  const cameraControls = useCameraControlsStore((state) => state.cameraControls);
  const cameraDirector = useCameraDirectorStore((state) => state.director);
  const springsRef = useRef<{ x: SpringValue<number>; y: SpringValue<number> } | null>(null);
  const springTargetsRef = useRef({ x: 0, y: 0 });
  const lastControlEndRef = useRef<number>(0);
  const scratch = useMemo(
    () => ({
      centroid: new Vector3(),
      target: new Vector3(),
      delta: new Vector3(),
      right: new Vector3(1, 0, 0),
      up: new Vector3(0, 1, 0),
    }),
    []
  );
  const springIds = useMemo(() => ({ x: "camera-nudge-x", y: "camera-nudge-y" }), []);

  const hasManuallyAdjustedRef = useRef(false);

  // Track user camera manipulation to pause nudging
  useEffect(() => {
    const controls = cameraControls;
    if (!controls) return;

    const onStart = () => {
      hasManuallyAdjustedRef.current = true;
    };
    const onEnd = () => {
      lastControlEndRef.current = performance.now();
    };

    controls.addEventListener("controlstart", onStart);
    controls.addEventListener("controlend", onEnd);

    return () => {
      controls.removeEventListener("controlstart", onStart);
      controls.removeEventListener("controlend", onEnd);
    };
  }, [cameraControls]);

  // Reset manual adjustment flag when cameraMode changes to nudge
  useEffect(() => {
    if (cameraMode === "nudge") {
      hasManuallyAdjustedRef.current = false;
    }
  }, [cameraMode]);

  // Reset manual adjustment flag when simulation starts running
  useEffect(() => {
    let prevInProgress = false;
    return useSimulationConfigStore.subscribe((state) => {
      if (state.simulationInProgress && !prevInProgress) {
        hasManuallyAdjustedRef.current = false;
      }
      prevInProgress = state.simulationInProgress;
    });
  }, []);

  // Reset manual adjustment flag when topology (node count) changes
  const nodeCount = projectionRef.current?.nodes.length ?? 0;
  const prevNodeCountRef = useRef(nodeCount);
  useEffect(() => {
    if (nodeCount !== prevNodeCountRef.current) {
      hasManuallyAdjustedRef.current = false;
      prevNodeCountRef.current = nodeCount;
    }
  }, [nodeCount]);

  useEffect(() => {
    return () => {
      const pool = usePoolStore.getState();
      pool.releaseItem(SPRING_POOL_KEY, springIds.x);
      pool.releaseItem(SPRING_POOL_KEY, springIds.y);
    };
  }, [springIds.x, springIds.y]);

  useFrame((_state, delta) => {
    if (cameraMode !== "nudge" || !cameraControlsEnabled) return;
    if (hasManuallyAdjustedRef.current) return;
    if (!cameraDirector) return;
    const controls = cameraDirector.getControls();
    if (!controls) return;

    // Respect cooldown after user interaction.
    if (performance.now() - lastControlEndRef.current < NUDGE_COOLDOWN_MS) return;

    const centroid = nodeStatsRef.current?.centroid;
    if (!centroid) return;
    const x = Number(centroid.x);
    const y = Number(centroid.y);
    const z = Number(centroid.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return;
    }

    const ortho = camera as OrthographicCamera;
    if (!ortho.isOrthographicCamera) return;

    const strength = cameraControlsActive
      ? DEFAULT_NUDGE_STRENGTH * ACTIVE_BLEND_MULTIPLIER
      : DEFAULT_NUDGE_STRENGTH;

    const baseWidth = ortho.right - ortho.left;
    const baseHeight = ortho.top - ortho.bottom;
    const viewWidth = baseWidth / ortho.zoom;
    const viewHeight = baseHeight / ortho.zoom;

    // Gentle zoom nudge: drift toward the zoom level that keeps the graph in frame.
    const bounds = nodeStatsRef.current?.bounds;
    const radius = Number(bounds?.radius ?? 0);
    if (Number.isFinite(radius) && radius > 1e-6) {
      const desiredZoom =
        (ZOOM_FRAME_RATIO * Math.min(baseWidth, baseHeight)) / (2 * radius);
      if (Number.isFinite(desiredZoom) && desiredZoom > 0) {
        const zoomDelta = desiredZoom - ortho.zoom;
        const maxZoomStep = Math.max(ortho.zoom * 0.05 * strength, 1e-4);
        if (Math.abs(zoomDelta) > 1e-4) {
          const nextZoom =
            ortho.zoom + Math.max(-maxZoomStep, Math.min(zoomDelta * strength, maxZoomStep));
          void cameraDirector.zoomTo(nextZoom, false);
        }
      }
    }

    scratch.centroid.set(x, y, z);
    controls.getTarget(scratch.target, true);

    scratch.right.set(1, 0, 0).applyQuaternion(ortho.quaternion).normalize();
    scratch.up.set(0, 1, 0).applyQuaternion(ortho.quaternion).normalize();
    scratch.delta.copy(scratch.centroid).sub(scratch.target);

    const dx = scratch.delta.dot(scratch.right);
    const dy = scratch.delta.dot(scratch.up);
    const deadzoneWorldX = DEFAULT_DEADZONE_NDC * viewWidth * 0.5;
    const deadzoneWorldY = DEFAULT_DEADZONE_NDC * viewHeight * 0.5;
    const excessX = Math.sign(dx) * Math.max(0, Math.abs(dx) - deadzoneWorldX);
    const excessY = -Math.sign(dy) * Math.max(0, Math.abs(dy) - deadzoneWorldY);
    const maxStepX = viewWidth * 0.05 * strength;
    const maxStepY = viewHeight * 0.05 * strength;
    const moveX = Math.max(-maxStepX, Math.min(excessX * strength, maxStepX));
    const moveY = Math.max(-maxStepY, Math.min(excessY * strength, maxStepY));
    if (!Number.isFinite(moveX) || !Number.isFinite(moveY)) return;

    if (!springsRef.current) {
      const pool = usePoolStore.getState();
      springsRef.current = {
        x: pool.getItem<SpringValue<number>>(SPRING_POOL_KEY, springIds.x),
        y: pool.getItem<SpringValue<number>>(SPRING_POOL_KEY, springIds.y),
      };
    }

    const springs = springsRef.current;
    if (!springs) return;

    if (Math.abs(moveX - springTargetsRef.current.x) > SPRING_EPSILON) {
      springTargetsRef.current.x = moveX;
      void springs.x.start({ to: moveX, config: NUDGE_SPRING_CONFIG });
    }
    if (Math.abs(moveY - springTargetsRef.current.y) > SPRING_EPSILON) {
      springTargetsRef.current.y = moveY;
      void springs.y.start({ to: moveY, config: NUDGE_SPRING_CONFIG });
    }

    const dtMs = Math.min(delta * 1000, 50);
    springs.x.advance(dtMs);
    springs.y.advance(dtMs);

    const smoothX = springs.x.get();
    const smoothY = springs.y.get();
    if (
      !Number.isFinite(smoothX) ||
      !Number.isFinite(smoothY) ||
      (Math.abs(smoothX) < SPRING_EPSILON && Math.abs(smoothY) < SPRING_EPSILON)
    ) {
      return;
    }

    // Keep the orbit pivot aligned with the centroid so orbiting feels anchored.
    controls.setOrbitPoint(x, y, z);

    void cameraDirector.truck(smoothX, smoothY, false);
  });
};
