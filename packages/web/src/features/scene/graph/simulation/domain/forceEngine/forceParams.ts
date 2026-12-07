import type { ChargeForceParams } from "@/shared/types/simulation";

// Types moved to shared, re-exported here for scene-internal backwards compat.
// (A type-only re-export creates no local binding, hence the separate import
// above for `BoundedChargeForceParams` below.)
export type {
  LinkForceParams,
  ChargeForceParams,
  CollideForceParams,
  RadialForceParams,
  AxisForceParams,
  ClusterMetaParams,
} from "@/shared/types/simulation";

export type { GravitySinksParams, SemanticShellFieldParams } from "@/shared/types/forces";

/**
 * Charge params as the worker reads them. `theta` is the Barnes-Hut accuracy
 * (lower is more exact and slower; 1.5 when absent). `maxNodes`, when set,
 * switches the charge off in any scene with more nodes than that (a scene of
 * exactly `maxNodes` keeps it), so a repulsion meant for small scenes never
 * costs the large-scene tick budget.
 */
export type BoundedChargeForceParams = ChargeForceParams &
  Readonly<{ theta?: number; maxNodes?: number }>;
