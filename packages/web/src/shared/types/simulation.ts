import type { Vector3Like } from "three";

export type SimulationWarmRequest = Readonly<{
  alphaTarget: number;
  alpha: number;
}>;

export type ForceId = string;

/** Opaque string identifier for a force implementation in the registry. */
export type ForceType = string;

/** Whether a force operates on edge topology (link force) or on nodes only. */
export type ForceCategory = 'node' | 'edge';

export type ForceParamValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | object;

export type ForceParams = Readonly<Record<string, ForceParamValue>>;

export interface ForceSink {
  id: string;
  position: Vector3Like;
}

/** Minimal force specification used to build/apply a force pipeline. Kept serializable, no d3 or Three.js references. */
export type ForceSpec<
  TParams = ForceParams,
  TType extends ForceType = ForceType,
> = Readonly<{
  id: ForceId;
  type: TType;
  enabled: boolean;
  /** Optional ordering when two forces must be deterministic. */
  priority?: number;
  params: TParams;
  /** Whether this force uses edge topology. 'edge' forces (e.g. link) respect edge active state. */
  category?: ForceCategory;
}>;

export type LinkForceParams = Readonly<{
  strength: number;
  distance: number;
}>;

export type ChargeForceParams = Readonly<{
  strength: number;
  distanceMax: number;
}>;

export type CollideForceParams = Readonly<{
  radiusBase: number;
  strength: number;
  iterations: number;
  /**
   * When set, a node's radius is never less than this many times the radius its dot draws at
   * (from its link count). A layout whose `radiusBase` is about a small dot's size sets it, so
   * two large dots pushed side by side still clear each other (#207).
   */
  dotFloor?: number;
}>;

export type RadialForceParams = Readonly<{
  radius: number;
  strength: number;
}>;

export type AxisForceParams = Readonly<{
  strength: number;
}>;

export type ClusterMetaParams = Readonly<{
  radius: number;
  spreadRadius: number;
  shellSpacing: number;
  jitterStrength: number;
}>;

// GravitySinksParams and SemanticShellFieldParams live in shared/types/forces

export type ForceParamsPatch = ForceSpec["params"];

export type ForceSpecPatch = Readonly<{
  id: string;
  enabled?: boolean;
  priority?: number;
  /** If provided, replaces the spec params wholesale. */
  params?: ForceParamsPatch;
}>;

/** Modifies a force pipeline by disabling, patching, or contributing force specs; used by feature overlays and simulation presets. */
export type ForcePipelineContribution = Readonly<{
  /** Overlay priority (higher applies first). */
  priority?: number;
  /** Suppresses the default force pipeline so a feature can install its own; only meaningful for overlay usage. */
  suppressDefaultPipeline?: boolean;
  /** Additional/overriding force specs contributed by the contribution. */
  forceSpecs?: readonly ForceSpec[];
  /** Disable a subset of force IDs without deleting them. */
  disableForceIds?: readonly string[];
  /** Patch existing force specs by id. */
  patches?: readonly ForceSpecPatch[];
}>;

export type ForceMode = "radial" | "cluster" | "force" | "tree" | "placed";

export type SimulationPresetId = string;
export type SimulationPresetIconKey = "radial" | "cluster" | "force" | "tree" | "placed" | "custom";

/** The parameter a tuning slider moves: `strength` for most forces, `strength01` for the gravity field. */
export type TunableParam = "strength" | "strength01";

/** One slider in the bottom strip's tuning popover: the forces whose strength it moves together (spec §9). */
export interface PresetTunableForce {
  label: string;
  forceIds: readonly string[];
  /** Absent: "strength". Must be a field of that force's editor config (`getForceEditorConfig`). */
  param?: TunableParam;
}

export type SimulationPreset = Readonly<{
  id: SimulationPresetId;
  label: string;
  description?: string;
  iconKey?: SimulationPresetIconKey;
  /** A tuning sandbox, offered in the layout switcher only in dev mode. */
  devOnly?: boolean;
  /** Runtime heuristics: velocityDecay, cluster kick, etc. */
  layoutMode: ForceMode;
  forceSpecs?: ForceSpec[];
  /** A composable patch over the canonical base pipeline. */
  contribution: ForcePipelineContribution;
  /** The forces the bottom strip lets a person tune. Absent: every standard force, one slider each. */
  tunableForces?: readonly PresetTunableForce[];
}>;

export type ForceOverlayContribution = ForcePipelineContribution;

/** Where a force layer is allowed to act. Scoped layers cannot raise global alpha. */
export type ForceLayerScope =
  | { kind: "global" }
  | { kind: "nodeIds"; ids: readonly string[] }
  | { kind: "queryResult"; queryId: string };

/** How a layer wants the scheduler warmed. Objects raise global alpha and are legal only for global scope. */
export type ForceLayerWarm =
  | "none"
  | "keep-alive"
  | { alpha: number; alphaTarget: number };

/** Provenance ordering for cascade/priority. */
export type ForceLayerOrigin = "preset" | "query" | "interaction" | "system";

export interface ForceOverlayProvider {
  /** Priority for overlay resolution (higher wins). */
  priority: number;
  getContribution: () => ForceOverlayContribution | null;
  /** Where the layer acts; omitted means { kind: "global" }. */
  scope?: ForceLayerScope;
  /** Provenance; omitted means "system". */
  origin?: ForceLayerOrigin;
  /** Declared warm intent; omitted means "none". Object warms are legal only when scope is global. */
  warm?: ForceLayerWarm;
}

export type SimulationConstraintContribution = Readonly<{
  /** Node IDs whose fixed positions should be preserved (not cleared). */
  preserveFixedNodeIds?: ReadonlySet<string>;
  /** Node IDs pinned to their current position (fx/fy/fz = x/y/z), auto-restored when unpinned. */
  pinToCurrentPositionNodeIds?: ReadonlySet<string>;
}>;

export interface SimulationConstraintProvider {
  /** Priority for constraint resolution (higher wins). */
  priority: number;
  getContribution: () => SimulationConstraintContribution | null;
}

/**
 * A plane in world space the simulation flattens onto in 2D mode: normal is world
 * `+Z` rotated by `quaternion`, plane passes through `origin`. `null` means 3D (no flattening).
 */
export interface ProjectionFrame {
  quaternion: [number, number, number, number];
  origin: Vector3Like;
}
