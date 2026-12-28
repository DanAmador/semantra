import { useEffect, useRef } from "react";
import { PerspectiveCamera } from "three";

import { AMBIENT_CONTROLS_ATTR, ORBIT_SPEED_RAD_S, stopAmbient, useAmbientStore, type WanderStyle } from "./ambientStore";
import { EMPTY_TRAIL, nextRandomNode, nextTrailStep, type TrailState } from "./wanderWalk";

import { useGraphStore } from "@/entities/brain/store";
import { selectAndFocusNode } from "@/features/command-palette/sceneNodeRows";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { inAppScope } from "@/shared/host/appScope";
import { isElement } from "@/shared/lib/dom";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { cancelAnimationFrame, clearTimeout, requestAnimationFrame, setTimeout } from "@/shared/lib/timers";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/** What stops the ambient camera, wherever on the page it lands, except on its own menu rows. */
const STOP_EVENTS = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

/** How Orbit eases into a new speed: this share of the gap per second. */
const EASE_PER_S = 1.6;
/** In 2D, the drift's phase turns this many times faster than Orbit would turn the camera in 3D. */
const DRIFT_RATE = 6;
/** In 2D, how far the drift reaches, as a share of the view's half height. */
const DRIFT_REACH = 0.03;
/** In 2D, how much the view breathes in and out. */
const BREATH = 0.01;

const viewHalfHeight = (controls: CameraControlsImpl): number => {
  const camera = controls.camera;
  if (camera instanceof PerspectiveCamera) return controls.distance * Math.tan((camera.fov * Math.PI) / 360);
  return (camera.top - camera.bottom) / (2 * camera.zoom);
};

/** Scales what the view holds by `factor` (over 1 shows more), on either camera. */
const scaleView = (controls: CameraControlsImpl, factor: number): void => {
  if (controls.isOrthographicCamera()) void controls.zoomTo(controls.camera.zoom / factor, false);
  else void controls.dollyTo(controls.distance * factor, false);
};

/** The nodes the Scene shows, and a node's neighbours, from the brain. */
const shownGraph = () => {
  const { graph } = useGraphStore.getState().brain;
  const ids: string[] = [];
  graph.forEachNode((id, attributes) => {
    if (isEntityActive(attributes as unknown as Record<string, unknown>)) ids.push(id);
  });
  return { ids, neighbours: (id: string) => graph.neighbors(id) };
};

interface WanderRun {
  trail: TrailState;
  current: string | null;
  /** When the last hop landed (`performance.now()`), 0 before the first. */
  at: number;
}

const FRESH_RUN: WanderRun = { trail: EMPTY_TRAIL, current: null, at: 0 };

const nextWanderNode = (style: WanderStyle, run: WanderRun): string | null => {
  const { ids, neighbours } = shownGraph();
  if (style === "random") return nextRandomNode(run.current, ids);
  const step = nextTrailStep(run.trail, ids, neighbours);
  run.trail = step.state;
  return step.next;
};

/**
 * Runs the ambient camera (ticket semantra/obsidian-demo/150) and draws Wander's progress bar.
 * Orbit turns the 3D camera around its target, eased into its speed; in 2D it drifts in a small
 * circle and breathes about 1%. Wander selects the next node and frames it every few seconds, the
 * way the palette does (`selectAndFocusNode`: the selection query, then the `cameraFocus` intent),
 * so the Scene stays a function of its queries. Mounted once over the Scene (`SceneSurface`).
 */
export const AmbientCamera = () => {
  const mode = useAmbientStore((s) => s.mode);
  const style = useAmbientStore((s) => s.wanderStyle);
  const paceS = useAmbientStore((s) => s.wanderPaceS);
  const running = mode !== "off";
  const barRef = useRef<HTMLDivElement>(null);
  const runRef = useRef<WanderRun>({ ...FRESH_RUN });

  // Any pointer down, wheel, touch or key stops it.
  useEffect(() => {
    if (!running) return;
    // Inside Obsidian only the app's own input stops it: typing in a note is not a touch on the Scene.
    const onInput = inAppScope((event: Event) => {
      if (isElement(event.target) && event.target.closest(`[${AMBIENT_CONTROLS_ATTR}]`)) return;
      stopAmbient();
    });
    for (const type of STOP_EVENTS) window.addEventListener(type, onInput, { capture: true, passive: true });
    return () => {
      for (const type of STOP_EVENTS) window.removeEventListener(type, onInput, { capture: true });
    };
  }, [running]);

  useEffect(() => {
    if (mode !== "orbit") return;
    renderQueue.setContinuous("ambient-orbit", true);
    let speed = 0;
    let phase = 0;
    let drift = { x: 0, y: 0 };
    let breath = 1;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      speed += (ORBIT_SPEED_RAD_S[useAmbientStore.getState().orbitSpeed] - speed) * Math.min(1, dt * EASE_PER_S);
      const controls = useCameraControlsStore.getState().cameraControls;
      if (controls && useSimulationConfigStore.getState().projectionFrame) {
        phase += speed * DRIFT_RATE * dt;
        const reach = viewHalfHeight(controls) * DRIFT_REACH;
        const next = { x: reach * (Math.cos(phase) - 1), y: reach * Math.sin(phase) };
        void controls.truck(next.x - drift.x, next.y - drift.y, false);
        drift = next;
        const nextBreath = 1 + BREATH * Math.sin(2 * phase);
        scaleView(controls, nextBreath / breath);
        breath = nextBreath;
      } else if (controls) {
        void controls.rotate(speed * dt, 0, false);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      renderQueue.setContinuous("ambient-orbit", false);
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "wander") {
      runRef.current = { ...FRESH_RUN };
      return;
    }
    const paceMs = paceS * 1000;
    const run = runRef.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const showProgress = (elapsed: number) => {
      const animation = barRef.current?.animate?.([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
        duration: paceMs,
        easing: "linear",
      });
      if (animation) animation.currentTime = elapsed;
    };
    const hop = () => {
      const next = nextWanderNode(style, run);
      if (next) selectAndFocusNode(next);
      run.current = next;
      run.at = performance.now();
      showProgress(0);
      timer = setTimeout(hop, paceMs);
    };
    // A new pace or style keeps the time already waited; the first hop is at once.
    const waited = run.at ? performance.now() - run.at : Infinity;
    if (waited >= paceMs) hop();
    else {
      showProgress(waited);
      timer = setTimeout(hop, paceMs - waited);
    }
    return () => clearTimeout(timer);
  }, [mode, style, paceS]);

  if (mode !== "wander") return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5">
      <div ref={barRef} data-ambient-progress="" className="h-full origin-left bg-primary/70" style={{ transform: "scaleX(0)" }} />
    </div>
  );
};
