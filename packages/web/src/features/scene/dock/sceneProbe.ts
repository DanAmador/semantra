/**
 * What the docked layout's gate measures (plan Task 1, spec §3): how many times the Scene's
 * Viewport mounted and unmounted, and whether its WebGL context was ever lost. Exposed on
 * `window.__semantraSceneProbe` for the live check; read directly by tests.
 */
export interface SceneProbeState {
  mounts: number;
  unmounts: number;
  contextLosses: number;
  contextRestores: number;
  /** The Scene's WebGL drawing element (R3F's `gl.domElement`). */
  glElement: HTMLCanvasElement | null;
}

const state: SceneProbeState = { mounts: 0, unmounts: 0, contextLosses: 0, contextRestores: 0, glElement: null };

export const sceneProbe = (): Readonly<SceneProbeState> => state;

/** Every Scene instance this probe has counted, and the ones mounted now. */
let seenScenes = new WeakSet<object>();
let liveScenes = new WeakSet<object>();

export const resetSceneProbe = (): void => {
  state.mounts = 0;
  state.unmounts = 0;
  state.contextLosses = 0;
  state.contextRestores = 0;
  state.glElement = null;
  seenScenes = new WeakSet();
  liveScenes = new WeakSet();
};

/**
 * Call from the Viewport's mount effect with an object that lives as long as that Viewport (a ref's
 * value); the returned function is its cleanup. Mounts are counted by that identity, not by effect
 * runs: React's StrictMode (on in dev, `main.tsx`) runs a mount's cleanup and its effect again on
 * the same instance, and that simulated remount must not read as one. Its cleanup counts an
 * unmount, which the re-run takes back in the same commit. A real remount is a new instance.
 */
export const noteSceneMount = (identity: object): (() => void) => {
  if (!seenScenes.has(identity)) {
    seenScenes.add(identity);
    state.mounts += 1;
  } else if (!liveScenes.has(identity)) {
    state.unmounts -= 1;
  }
  liveScenes.add(identity);
  return () => {
    liveScenes.delete(identity);
    state.unmounts += 1;
  };
};

export const watchSceneGl = (element: HTMLCanvasElement): (() => void) => {
  state.glElement = element;
  const lost = () => {
    state.contextLosses += 1;
  };
  const restored = () => {
    state.contextRestores += 1;
  };
  element.addEventListener("webglcontextlost", lost);
  element.addEventListener("webglcontextrestored", restored);
  return () => {
    element.removeEventListener("webglcontextlost", lost);
    element.removeEventListener("webglcontextrestored", restored);
  };
};

export const exposeSceneProbe = (target: Window | undefined = typeof window === "undefined" ? undefined : window): void => {
  if (!target) return;
  (target as Window & { __semantraSceneProbe?: SceneProbeState }).__semantraSceneProbe = state;
};

// Dev builds only (spec §3, pre-flight P8). At module load, so both shells and the phone path expose it:
// `Viewport` imports this module wherever the Scene is drawn. Production builds drop this branch.
if (import.meta.env.DEV) exposeSceneProbe();
