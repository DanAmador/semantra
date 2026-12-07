import { create } from "zustand";

import { prefersReducedMotion } from "@/shared/lib/motion";

/**
 * The ambient camera (ticket semantra/obsidian-demo/150): Orbit turns the camera slowly, Wander
 * hops from node to node. One runs at a time, started from the View menu, and any pointer down,
 * wheel, touch or key on the page stops it (`AmbientCamera`). Not persisted: a moment of the
 * session, never a part of the Workspace.
 */
export type AmbientMode = "off" | "orbit" | "wander";
export type OrbitSpeed = "calm" | "slow" | "lively";
export type WanderStyle = "trails" | "random";

/** How fast Orbit turns, in radians a second. */
export const ORBIT_SPEED_RAD_S: Record<OrbitSpeed, number> = { calm: 0.018, slow: 0.035, lively: 0.07 };

export const WANDER_PACE_MIN_S = 2;
export const WANDER_PACE_MAX_S = 30;

/** Marks the menu rows that set the ambient camera: input there changes it, it does not stop it. */
export const AMBIENT_CONTROLS_ATTR = "data-ambient-controls";

interface AmbientState {
  mode: AmbientMode;
  orbitSpeed: OrbitSpeed;
  wanderStyle: WanderStyle;
  /** Seconds between two Wander hops. */
  wanderPaceS: number;
}

export const useAmbientStore = create<AmbientState>(() => ({
  mode: "off",
  orbitSpeed: "slow",
  wanderStyle: "trails",
  wanderPaceS: 6,
}));

/** Starts a mode, ending the other. Orbit does not start when the system asks for reduced motion. */
export const startAmbient = (mode: Exclude<AmbientMode, "off">): void => {
  if (mode === "orbit" && prefersReducedMotion()) return;
  useAmbientStore.setState({ mode });
};

/** Ends whichever mode runs. Safe to call when none does. */
export const stopAmbient = (): void => {
  if (useAmbientStore.getState().mode !== "off") useAmbientStore.setState({ mode: "off" });
};

export const setOrbitSpeed = (orbitSpeed: OrbitSpeed): void => useAmbientStore.setState({ orbitSpeed });
export const setWanderStyle = (wanderStyle: WanderStyle): void => useAmbientStore.setState({ wanderStyle });
export const setWanderPace = (seconds: number): void =>
  useAmbientStore.setState({ wanderPaceS: Math.min(WANDER_PACE_MAX_S, Math.max(WANDER_PACE_MIN_S, seconds)) });
