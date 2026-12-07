import type { Vector3Like } from "three";
import { create } from "zustand";

import { setWith, setWithout } from "@/shared/lib/setOperations";
import {
  assertScopedWarmIsLocal,
  describeForceLayers,
} from "@/shared/types/forceLayers";
import type { ForceLayerDescriptor } from "@/shared/types/forceLayers";
import type {
  ForceOverlayContribution,
  ForceOverlayProvider,
  ForceSpec,
  ProjectionFrame,
  SimulationConstraintContribution,
  SimulationConstraintProvider,
  SimulationWarmRequest,
} from "@/shared/types/simulation";

type SinkPatchScalar = string | number | boolean | null | undefined;
type SinkPatchMap = Readonly<Record<string, SinkPatchScalar>>;
type SinkPatchValue = SinkPatchScalar | Vector3Like | SinkPatchMap;

export type SimulationConfigSink = {
  id: string;
  position?: Vector3Like;
} & Record<string, SinkPatchValue>;

export type SimulationConfigSinkPatch = Readonly<Record<string, SinkPatchValue>>;

interface ForceParamsWithSinks {
  sinks?: SimulationConfigSink[];
}

/** Today's hardcoded 2D plane: identity quaternion (normal `(0,0,1)`), origin at world origin, i.e. `z = 0`. */
export const WORLD_XY_FRAME: ProjectionFrame = {
  quaternion: [0, 0, 0, 1],
  origin: { x: 0, y: 0, z: 0 },
};

export interface SimulationConfigState {
  /**
   * Viewport dimensionality, derived from `projectionFrame` and kept in sync by
   * `setProjectionFrame`. Kept as real state since non-hook call sites read it via
   * `getState()`; prefer `useSimulationDimensionality` for reads.
   */
  dimensionality: 2 | 3;
  /** Bumps whenever dimensionality changes (triggers simulation rebuild in useSimulationRunner). Aliased to `projectionFrameEpoch`. */
  dimensionalityEpoch: number;

  /** The plane the simulation flattens onto in 2D; `null` = 3D (no frame). */
  projectionFrame: ProjectionFrame | null;
  /** Bumps whenever `projectionFrame` changes. */
  projectionFrameEpoch: number;

  /** Whether newly materialized expansion children receive semantic fan motion. */
  semanticExpansionEnabled: boolean;
  /** Persistent semantic layout influence, deliberately separate from global alpha. */
  semanticExpansionStrength01: number;
  /**
   * How tightly each Group holds together when the Cluster preset, or Force with a Grouping
   * arranging, lays the Scene out by Groups (#116), 0 to 1. Scales the pull toward each Group's
   * region; the default leaves the presets as tuned. Saved with the workspace.
   */
  groupCohesion01: number;
  /**
   * Height by (semantra/obsidian-demo/145): what a layout's height shows, a node's role or a
   * field's value; null leaves height to the layout. Saved with the workspace.
   */
  heightBy: HeightBy | null;

  /** Canonical force specs (data-driven pipeline). */
  forceSpecs: ForceSpec[];
  /** Bumps whenever force specs change. */
  forceSpecsEpoch: number;

  /** Whether the simulation is currently running (set by scene lifecycle). */
  simulationInProgress: boolean;

  /** Warm requests (request-only, scene lifecycle applies to d3). */
  simulationWarmRequests: Map<string, SimulationWarmRequest>;
  simulationWarmReasonCount: number;

  /** Guard to prevent simulation recreation during drag. */
  isDragActive: boolean;
  /** Track which nodes are currently being dragged. */
  draggedNodeIds: Set<string>;
  /** Buffer-authoritative fixed positions for active node drag. */
  draggedNodePositions: Map<string, Vector3Like>;
  /**
   * Nodes a drag let go of that stay where they came to rest (#109): no force moves them until
   * they are dragged again or the layout re-runs (`releaseHeldNodes`): a preset switch or reset,
   * the 2D/3D switch, "reset to origin", or a Grouping re-layout (the line the layout follows
   * changes, its algorithm result lands with new Groups, or the cohesion knob moves). An Alt
   * release pins instead of holding, and an unpin lets any hold under the pin go. A node that
   * leaves the Scene loses its hold. Not persisted.
   */
  heldNodeIds: ReadonlySet<string>;
  /** Narrow revision for drag/fixed constraint updates that should not rebuild force plans. */
  dragConstraintRevision: number;
  isGravitySinkDragActive: boolean;

  /** Force overlay providers (interaction-hub-style registration). */
  forceOverlayProviders: Map<string, ForceOverlayProvider>;
  /** Enabled overlay IDs. */
  enabledForceOverlays: Set<string>;
  /** Bumps whenever overlay provider/enabled set changes. */
  forceOverlaysEpoch: number;
  notifyForceOverlaysChanged: () => void;

  /** Constraint providers (interaction-hub-style registration). */
  constraintProviders: Map<string, SimulationConstraintProvider>;
  /** Enabled constraint provider IDs. */
  enabledConstraints: Set<string>;
  /** Bumps whenever constraints provider/enabled set changes. */
  constraintsEpoch: number;

  /** Camera lens mode; both use a real THREE.OrthographicCamera. */
  cameraProjection: 'perspective' | 'orthographic';
  /** FOV in degrees; also drives ortho frustum half-height (distance x tan(fov/2)). */
  perspectiveFov: number;

  /** Enables debug rendering for force gizmos. */
  debugForceGizmosEnabled: boolean;
  /** Per-force gizmo enablement (id -> enabled). */
  forceGizmoEnabledById: Record<string, boolean>;
  /** Selected force ID for tuning parameters. */
  selectedForceId: string | null;

  // --- Actions ---

  setDimensionality: (d: 2 | 3) => void;
  setProjectionFrame: (frame: ProjectionFrame | null) => void;
  setSemanticExpansionEnabled: (enabled: boolean) => void;
  setSemanticExpansionStrength01: (strength01: number) => void;
  setGroupCohesion01: (cohesion01: number) => void;
  setHeightBy: (heightBy: HeightBy | null) => void;
  setCameraProjection: (mode: 'perspective' | 'orthographic') => void;
  setPerspectiveFov: (fov: number) => void;

  setForceSpecs: (specs: ForceSpec[]) => void;
  patchForceSpec: (
    id: string,
    patch: Partial<Pick<ForceSpec, "enabled" | "priority" | "params">>
  ) => void;
  toggleForceSpec: (id: string) => void;
  getForceSpecById: (id: string) => ForceSpec | null;
  updateForceSpecParams: <T = ForceSpec["params"]>(
    id: string,
    updater: (params: T) => T
  ) => void;
  updateForceSpecSinks: <T extends SimulationConfigSink = SimulationConfigSink>(
    id: string,
    updater: (sinks: T[]) => T[]
  ) => void;
  patchSinkById: (specId: string, sinkId: string, patch: SimulationConfigSinkPatch) => void;
  patchSinkPositionById: (specId: string, sinkId: string, position: Vector3Like) => void;
  removeSinkById: (specId: string, sinkId: string) => void;
  getSinkWorldPosition: (specId: string, sinkId: string) => Vector3Like | null;

  setSimulationInProgress: (inProgress: boolean) => void;

  warmSimulation: (reason: string, options?: Partial<SimulationWarmRequest>) => void;
  coolSimulation: (reason: string) => void;

  beginNodeDrag: (nodeIds: Set<string>) => void;
  updateNodeDragPositions: (positions: Map<string, Vector3Like>) => void;
  /** Ends the drag. With `hold`, the dragged nodes are held where they come to rest (#109);
   *  without it they are let go free (and lose any earlier hold). */
  endNodeDrag: (options?: { hold?: boolean }) => void;
  /** Lets held nodes go (#109): the listed ones, or every one when the layout re-runs. */
  releaseHeldNodes: (nodeIds?: Iterable<string>) => void;
  beginSinkDrag: () => void;
  endSinkDrag: () => void;

  registerForceOverlayProvider: (id: string, provider: ForceOverlayProvider) => () => void;
  setForceOverlayEnabled: (id: string, enabled: boolean) => void;
  getActiveForceOverlayContributions: () => ForceOverlayContribution[];
  describeForceLayers: () => ForceLayerDescriptor[];

  registerConstraintProvider: (id: string, provider: SimulationConstraintProvider) => () => void;
  setConstraintEnabled: (id: string, enabled: boolean) => void;
  getActiveConstraintContributions: () => SimulationConstraintContribution[];

  setForceGizmoEnabled: (id: string, enabled: boolean) => void;
  setDebugForceGizmosEnabled: (enabled: boolean) => void;
  setSelectedForceId: (id: string | null) => void;
}

/** The group cohesion knob's default: the presets' own pull (#116). */
export const DEFAULT_GROUP_COHESION = 0.5;

const clampCohesion = (cohesion01: number): number =>
  Number.isFinite(cohesion01) ? Math.min(1, Math.max(0, cohesion01)) : DEFAULT_GROUP_COHESION;

/** What a layout's height shows (semantra/obsidian-demo/145): each node's role, or a number or date field. */
export type HeightBy = { by: "role" } | { by: "field"; field: string };

/** A saved `heightBy` as this build reads it; anything else (an older doc, a malformed one) is off. */
export const parseHeightBy = (raw: unknown): HeightBy | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as { by?: unknown; field?: unknown };
  if (value.by === "role") return { by: "role" };
  if (value.by === "field" && typeof value.field === "string" && value.field !== "") return { by: "field", field: value.field };
  return null;
};

// ---------- Default warm request ----------

const DEFAULT_WARM_ALPHA_TARGET = 0.3;
const DEFAULT_WARM_ALPHA = 1;

/** The shared shape both provider registries hold: priority + a nullable contribution. */
interface PrioritizedProvider<C> {
  priority: number;
  getContribution: () => C | null;
}

export const useSimulationConfigStore = create<SimulationConfigState>((set, get) => {
  // Shared register/setEnabled/getActive registry for overlays and constraints;
  // `compare` is never normalized, overlays sort ascending, constraints descending.
  const providerRegistryActions = <P extends PrioritizedProvider<C>, C>(cfg: {
    getProviders: (s: SimulationConfigState) => Map<string, P>;
    getEnabled: (s: SimulationConfigState) => Set<string>;
    getEpoch: (s: SimulationConfigState) => number;
    patch: (
      providers: Map<string, P>,
      enabled: Set<string>,
      epoch: number
    ) => Partial<SimulationConfigState>;
    compare: (a: P, b: P) => number;
    onRegister?: (id: string, provider: P) => void;
  }) => ({
    register: (id: string, provider: P): (() => void) => {
      cfg.onRegister?.(id, provider);
      const existing = cfg.getProviders(get()).get(id);
      if (existing !== provider) {
        set((state) => {
          const next = new Map(cfg.getProviders(state));
          next.set(id, provider);
          return cfg.patch(next, cfg.getEnabled(state), cfg.getEpoch(state) + 1);
        });
      }
      return () => {
        set((state) => {
          if (cfg.getProviders(state).get(id) !== provider) return state;
          const next = new Map(cfg.getProviders(state));
          next.delete(id);
          return cfg.patch(next, setWithout(cfg.getEnabled(state), id), cfg.getEpoch(state) + 1);
        });
      };
    },
    setEnabled: (id: string, enabled: boolean): void => {
      set((state) => {
        const current = cfg.getEnabled(state);
        const next = enabled ? setWith(current, id) : setWithout(current, id);
        if (next.size === current.size) return state;
        return cfg.patch(cfg.getProviders(state), next, cfg.getEpoch(state) + 1);
      });
    },
    getActiveContributions: (): C[] => {
      const state = get();
      const enabled = cfg.getEnabled(state);
      return Array.from(cfg.getProviders(state).entries())
        .filter(([id]) => enabled.has(id))
        .sort(([, a], [, b]) => cfg.compare(a, b))
        .map(([, provider]) => provider.getContribution())
        .filter((c): c is C => Boolean(c));
    },
  });

  const overlayRegistry = providerRegistryActions<ForceOverlayProvider, ForceOverlayContribution>({
    getProviders: (s) => s.forceOverlayProviders,
    getEnabled: (s) => s.enabledForceOverlays,
    getEpoch: (s) => s.forceOverlaysEpoch,
    patch: (forceOverlayProviders, enabledForceOverlays, forceOverlaysEpoch) => ({
      forceOverlayProviders,
      enabledForceOverlays,
      forceOverlaysEpoch,
    }),
    compare: (a, b) => a.priority - b.priority,
    onRegister: assertScopedWarmIsLocal,
  });

  const constraintRegistry = providerRegistryActions<
    SimulationConstraintProvider,
    SimulationConstraintContribution
  >({
    getProviders: (s) => s.constraintProviders,
    getEnabled: (s) => s.enabledConstraints,
    getEpoch: (s) => s.constraintsEpoch,
    patch: (constraintProviders, enabledConstraints, constraintsEpoch) => ({
      constraintProviders,
      enabledConstraints,
      constraintsEpoch,
    }),
    compare: (a, b) => b.priority - a.priority,
  });

  return {
  dimensionality: 3,
  dimensionalityEpoch: 0,

  projectionFrame: null,
  projectionFrameEpoch: 0,

  semanticExpansionEnabled: true,
  semanticExpansionStrength01: 0.38,
  groupCohesion01: DEFAULT_GROUP_COHESION,
  heightBy: null,

  forceSpecs: [],
  forceSpecsEpoch: 0,

  simulationInProgress: false,

  simulationWarmRequests: new Map(),
  simulationWarmReasonCount: 0,

  isDragActive: false,
  draggedNodeIds: new Set(),
  draggedNodePositions: new Map(),
  heldNodeIds: new Set(),
  dragConstraintRevision: 0,
  isGravitySinkDragActive: false,

  forceOverlayProviders: new Map(),
  enabledForceOverlays: new Set(),
  forceOverlaysEpoch: 0,
  notifyForceOverlaysChanged: () =>
    set((state) => ({ forceOverlaysEpoch: state.forceOverlaysEpoch + 1 })),

  constraintProviders: new Map(),
  enabledConstraints: new Set(),
  constraintsEpoch: 0,

  cameraProjection: 'orthographic',
  perspectiveFov: 35,

  debugForceGizmosEnabled: import.meta.env.DEV,
  forceGizmoEnabledById: {},
  selectedForceId: "link",

  // Frame is currently hardwired to WORLD_XY_FRAME (2D) or null (3D); no other frame is captured yet.
  setDimensionality: (d) => get().setProjectionFrame(d === 2 ? WORLD_XY_FRAME : null),

  setProjectionFrame: (frame) =>
    set((state) => {
      if (state.projectionFrame === frame) return state;
      const nextEpoch = state.projectionFrameEpoch + 1;
      return {
        projectionFrame: frame,
        projectionFrameEpoch: nextEpoch,
        dimensionality: frame ? 2 : 3,
        dimensionalityEpoch: nextEpoch,
      };
    }),

  setSemanticExpansionEnabled: (enabled) => set({ semanticExpansionEnabled: enabled }),
  setSemanticExpansionStrength01: (strength01) => set({
    semanticExpansionStrength01: Math.max(0.1, Math.min(0.75, strength01)),
  }),
  setGroupCohesion01: (cohesion01) => {
    const next = clampCohesion(cohesion01);
    if (next !== get().groupCohesion01) set({ groupCohesion01: next });
  },
  setHeightBy: (heightBy) => {
    if (JSON.stringify(get().heightBy) !== JSON.stringify(heightBy)) set({ heightBy });
  },

  // --- Force spec actions ---

  setForceSpecs: (specs) =>
    set((state) => ({
      forceSpecs: specs,
      forceSpecsEpoch: state.forceSpecsEpoch + 1,
    })),

  patchForceSpec: (id, patch) =>
    set((state) => {
      const idx = state.forceSpecs.findIndex((s) => s.id === id);
      if (idx < 0) return state;
      const next = [...state.forceSpecs];
      next[idx] = {
        ...next[idx],
        enabled: patch.enabled ?? next[idx].enabled,
        priority: patch.priority ?? next[idx].priority,
        params: patch.params ?? next[idx].params,
      };
      return { forceSpecs: next, forceSpecsEpoch: state.forceSpecsEpoch + 1 };
    }),

  toggleForceSpec: (id) =>
    set((state) => {
      const idx = state.forceSpecs.findIndex((s) => s.id === id);
      if (idx < 0) return state;
      const next = [...state.forceSpecs];
      next[idx] = { ...next[idx], enabled: !next[idx].enabled };
      return { forceSpecs: next, forceSpecsEpoch: state.forceSpecsEpoch + 1 };
    }),

  getForceSpecById: (id) => {
    const spec = get().forceSpecs.find((s) => s.id === id);
    return spec ?? null;
  },

  updateForceSpecParams: <T = ForceSpec["params"]>(id: string, updater: (params: T) => T) =>
    set((state) => {
      const idx = state.forceSpecs.findIndex((s) => s.id === id);
      if (idx < 0) return state;
      const prevSpec = state.forceSpecs[idx];
      const prevParams = (prevSpec.params as T) ?? ({} as T);
      const nextParams = updater(prevParams);
      if (nextParams === prevParams) return state;
      const next = [...state.forceSpecs];
      next[idx] = { ...prevSpec, params: nextParams as ForceSpec["params"] };
      return { forceSpecs: next, forceSpecsEpoch: state.forceSpecsEpoch + 1 };
    }),

  updateForceSpecSinks: <T extends SimulationConfigSink = SimulationConfigSink>(
    id: string,
    updater: (sinks: T[]) => T[]
  ) =>
    get().updateForceSpecParams<ForceParamsWithSinks>(id, (params) => {
      const prevSinks = (Array.isArray(params?.sinks) ? params.sinks : []) as T[];
      const nextSinks = updater(prevSinks);
      if (nextSinks === prevSinks) return params;
      return { ...(params ?? {}), sinks: nextSinks };
    }),

  patchSinkById: (specId, sinkId, patch) =>
    get().updateForceSpecSinks(specId, (sinks: SimulationConfigSink[]) => {
      const idx = sinks.findIndex((s) => String(s?.id ?? "") === sinkId);
      if (idx < 0) return sinks;
      const next = [...sinks];
      next[idx] = { ...next[idx], ...patch };
      return next;
    }),

  patchSinkPositionById: (specId, sinkId, position) =>
    set((state) => {
      const specIdx = state.forceSpecs.findIndex((s) => s.id === specId);
      if (specIdx < 0) return state;

      const spec = state.forceSpecs[specIdx];
      const params = (spec?.params as ForceParamsWithSinks) ?? {};
      const sinks = Array.isArray(params.sinks) ? params.sinks : [];
      const sinkIdx = sinks.findIndex((s) => String(s?.id ?? "") === sinkId);
      if (sinkIdx < 0) return state;

      const sink = sinks[sinkIdx];
      const nextPos = { x: Number(position.x), y: Number(position.y), z: Number(position.z) };

      const mutableSink = sink as SimulationConfigSink;
      if (mutableSink.position) {
        const mutablePos = mutableSink.position as { x: number; y: number; z: number };
        mutablePos.x = nextPos.x;
        mutablePos.y = nextPos.y;
        mutablePos.z = nextPos.z;
      } else {
        mutableSink.position = nextPos;
      }

      const nextSinks = [...sinks];
      const nextParams = { ...(params ?? {}), sinks: nextSinks };
      const nextSpecs = [...state.forceSpecs];
      nextSpecs[specIdx] = { ...spec, params: nextParams };

      return { forceSpecs: nextSpecs };
    }),

  removeSinkById: (specId, sinkId) =>
    get().updateForceSpecSinks(specId, (sinks: SimulationConfigSink[]) =>
      sinks.filter((s) => String(s?.id ?? "") !== sinkId)
    ),

  getSinkWorldPosition: (specId, sinkId) => {
    const spec = get().forceSpecs.find((s) => s.id === specId);
    const params = (spec?.params as ForceParamsWithSinks) ?? {};
    const sinks = Array.isArray(params.sinks) ? params.sinks : [];
    const sink = sinks.find((s) => String(s?.id ?? "") === sinkId);
    return sink?.position ?? null;
  },

  // --- Simulation status ---

  setSimulationInProgress: (inProgress) => set({ simulationInProgress: inProgress }),

  // --- Warm requests (request-only: scene lifecycle applies to d3) ---

  warmSimulation: (reason, options) => {
    const config: SimulationWarmRequest = {
      alphaTarget: options?.alphaTarget ?? DEFAULT_WARM_ALPHA_TARGET,
      alpha: options?.alpha ?? DEFAULT_WARM_ALPHA,
    };
    set((state) => {
      const existing = state.simulationWarmRequests.get(reason);
      if (
        existing &&
        existing.alphaTarget === config.alphaTarget &&
        existing.alpha === config.alpha
      ) {
        return state;
      }
      const requests = new Map(state.simulationWarmRequests);
      requests.set(reason, config);
      return {
        simulationWarmRequests: requests,
        simulationWarmReasonCount: requests.size,
        simulationInProgress: true,
      };
    });
  },

  coolSimulation: (reason) => {
    set((state) => {
      if (!state.simulationWarmRequests.has(reason)) return state;
      const requests = new Map(state.simulationWarmRequests);
      requests.delete(reason);
      return {
        simulationWarmRequests: requests,
        simulationWarmReasonCount: requests.size,
        simulationInProgress: requests.size > 0,
      };
    });
  },

  // --- Drag state ---

  beginNodeDrag: (nodeIds) =>
    set((state) => ({
      isDragActive: true,
      draggedNodeIds: new Set(nodeIds),
      dragConstraintRevision: state.dragConstraintRevision + 1,
    })),
  updateNodeDragPositions: (positions) =>
    set((state) => ({
      draggedNodePositions: positions,
      dragConstraintRevision: state.dragConstraintRevision + 1,
    })),
  endNodeDrag: (options) =>
    set((state) => {
      const heldNodeIds = new Set(state.heldNodeIds);
      state.draggedNodeIds.forEach((nodeId) => {
        if (options?.hold) heldNodeIds.add(nodeId);
        else heldNodeIds.delete(nodeId);
      });
      return {
        isDragActive: false,
        draggedNodeIds: new Set(),
        draggedNodePositions: new Map(),
        heldNodeIds,
        dragConstraintRevision: state.dragConstraintRevision + 1,
      };
    }),
  releaseHeldNodes: (nodeIds) =>
    set((state) => {
      const heldNodeIds = new Set(state.heldNodeIds);
      if (nodeIds) for (const nodeId of nodeIds) heldNodeIds.delete(nodeId);
      else heldNodeIds.clear();
      if (heldNodeIds.size === state.heldNodeIds.size) return state;
      return { heldNodeIds, dragConstraintRevision: state.dragConstraintRevision + 1 };
    }),
  beginSinkDrag: () => set({ isGravitySinkDragActive: true }),
  endSinkDrag: () => set({ isGravitySinkDragActive: false }),

  // --- Force overlay providers ---

  registerForceOverlayProvider: overlayRegistry.register,

  setForceOverlayEnabled: overlayRegistry.setEnabled,

  getActiveForceOverlayContributions: overlayRegistry.getActiveContributions,

  describeForceLayers: () => {
    const state = get();
    return describeForceLayers(state.forceOverlayProviders, state.enabledForceOverlays);
  },

  // --- Constraint providers ---

  registerConstraintProvider: constraintRegistry.register,

  setConstraintEnabled: constraintRegistry.setEnabled,

  getActiveConstraintContributions: constraintRegistry.getActiveContributions,

  // --- Camera projection ---

  setCameraProjection: (mode) => set({ cameraProjection: mode }),
  setPerspectiveFov: (fov) => set({ perspectiveFov: fov }),

  // --- Gizmo state ---

  setForceGizmoEnabled: (id, enabled) =>
    set((state) => ({
      forceGizmoEnabledById: { ...state.forceGizmoEnabledById, [id]: enabled },
    })),

  setDebugForceGizmosEnabled: (enabled) => set({ debugForceGizmosEnabled: enabled }),

  setSelectedForceId: (id) => set({ selectedForceId: id }),
  };
});

/** Subscribes only to the dimensionality slice, derived from `projectionFrame` so it stays correct even if something bypasses `setDimensionality`. */
export const useSimulationDimensionality = (): 2 | 3 =>
  useSimulationConfigStore((state) => (state.projectionFrame ? 2 : 3));

/** Selector hook that subscribes only to the cameraProjection slice. */
export const useSimulationCameraProjection = (): 'perspective' | 'orthographic' =>
  useSimulationConfigStore((state) => state.cameraProjection);

/** Selector hook that subscribes only to the perspectiveFov slice. */
export const usePerspectiveFov = (): number =>
  useSimulationConfigStore((state) => state.perspectiveFov);
