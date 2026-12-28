import { MathUtils } from "three";

import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { toFiniteNumber } from "@/shared/lib/math";
import type { KinematicVector3Like } from "@/shared/lib/three";
import type { GravitySinkDescriptor } from "@/shared/types/forces";
export type { GravitySinkDescriptor } from "@/shared/types/forces";
// Re-export factory so scene-internal callers don't need to update imports.
export { createOriginGravitySink } from "@/shared/lib/originGravitySink";


interface GravityFieldForceOptions<Node> {
  sinks: GravitySinkDescriptor<Node>[];
  getNodeId: (node: Node) => string;
  /** Node-level influence [0..1]; hardcoded to 1 for now, kept as a hook for future
   *  per-sink/field weighting. */
  getNodeInfluence01?: (nodeId: string, sinkId: string) => number;

  enabled?: boolean;

  /** Global attraction strength [0..1]. */
  strength01: number;
  /** Repulsion within the sink core [0..1]. */
  repel01: number;
  /** Core radius (soft repulsion) [0..1]. */
  coreRadius01: number;
  /** Falloff exponent [0..1] mapped to a physical exponent. */
  falloff01: number;
  /** Softening term [0..1] mapped to a physical epsilon in world units. */
  softening01: number;

  /** Max acceleration per tick [0..1] mapped to a world-units clamp for stability. */
  maxAccel01: number;

  /** Debug/advanced: overrides normalized→physical mapping ranges; not user-facing
   *  in the main Physics panel, tuned via the sink context menu. */
  mapping?: Partial<{
    coreRadiusMin: number;
    coreRadiusMax: number;
    epsilonMin: number;
    epsilonMax: number;
    strengthMinExp10: number;
    strengthMaxExp10: number;
    falloffMin: number;
    falloffMax: number;
    maxAccelMin: number;
    maxAccelMax: number;
  }>;
}

type ResolvedFieldParams = Readonly<{
  strengthK: number;
  repelMaxAccel: number;
  coreRadius: number;
  falloffExp: number;
  epsilon: number;
  maxAccel: number;
}>;

// Fixed scene-scale constants (explicitly chosen; not dataset-aware).
export const DEFAULT_GRAVITY_FIELD_MAPPING = {
  coreRadiusMin: 30,
  coreRadiusMax: 650,
  epsilonMin: 1.0,
  epsilonMax: 160.0,
  // Intentionally strong: gravity should be obvious at scene scales ~[200..4000].
  strengthMinExp10: 4.0, // 1e4
  strengthMaxExp10: 7.0, // 1e7
  falloffMin: 1.0,
  falloffMax: 2.6,
  // Accel clamp in world units per tick. Higher = more obvious effect.
  maxAccelMin: 0.04,
  maxAccelMax: 20.0,
} as const;

const resolveMapping = (
  mapping: GravityFieldForceOptions<never>["mapping"] | undefined
) => {
  const m = mapping ?? {};

  const coreRadiusMin = Math.max(
    0,
    toFiniteNumber(m.coreRadiusMin, DEFAULT_GRAVITY_FIELD_MAPPING.coreRadiusMin)
  );
  const coreRadiusMax = Math.max(
    coreRadiusMin,
    toFiniteNumber(m.coreRadiusMax, DEFAULT_GRAVITY_FIELD_MAPPING.coreRadiusMax)
  );

  const epsilonMin = Math.max(
    0,
    toFiniteNumber(m.epsilonMin, DEFAULT_GRAVITY_FIELD_MAPPING.epsilonMin)
  );
  const epsilonMax = Math.max(
    epsilonMin,
    toFiniteNumber(m.epsilonMax, DEFAULT_GRAVITY_FIELD_MAPPING.epsilonMax)
  );

  const strengthMinExp10 = toFiniteNumber(
    m.strengthMinExp10,
    DEFAULT_GRAVITY_FIELD_MAPPING.strengthMinExp10
  );
  const strengthMaxExp10 = Math.max(
    strengthMinExp10,
    toFiniteNumber(m.strengthMaxExp10, DEFAULT_GRAVITY_FIELD_MAPPING.strengthMaxExp10)
  );

  const falloffMin = Math.max(
    0.01,
    toFiniteNumber(m.falloffMin, DEFAULT_GRAVITY_FIELD_MAPPING.falloffMin)
  );
  const falloffMax = Math.max(
    falloffMin,
    toFiniteNumber(m.falloffMax, DEFAULT_GRAVITY_FIELD_MAPPING.falloffMax)
  );

  const maxAccelMin = Math.max(
    0,
    toFiniteNumber(m.maxAccelMin, DEFAULT_GRAVITY_FIELD_MAPPING.maxAccelMin)
  );
  const maxAccelMax = Math.max(
    maxAccelMin,
    toFiniteNumber(m.maxAccelMax, DEFAULT_GRAVITY_FIELD_MAPPING.maxAccelMax)
  );

  return {
    coreRadiusMin,
    coreRadiusMax,
    epsilonMin,
    epsilonMax,
    strengthMinExp10,
    strengthMaxExp10,
    falloffMin,
    falloffMax,
    maxAccelMin,
    maxAccelMax,
  } as const;
};

const resolveFieldParams = <Node,>(
  options: GravityFieldForceOptions<Node>
): ResolvedFieldParams => {
  const strength01 = MathUtils.clamp(options.strength01, 0, 1);
  const repel01 = MathUtils.clamp(options.repel01, 0, 1);
  const coreRadius01 = MathUtils.clamp(options.coreRadius01, 0, 1);
  const falloff01 = MathUtils.clamp(options.falloff01, 0, 1);
  const softening01 = MathUtils.clamp(options.softening01, 0, 1);
  const maxAccel01 = MathUtils.clamp(options.maxAccel01, 0, 1);

  const mapping = resolveMapping(options.mapping);

  const strengthK =
    10 ** MathUtils.lerp(mapping.strengthMinExp10, mapping.strengthMaxExp10, strength01);

  const coreRadius = MathUtils.lerp(
    mapping.coreRadiusMin,
    mapping.coreRadiusMax,
    coreRadius01
  );

  const falloffExp = MathUtils.lerp(
    mapping.falloffMin,
    mapping.falloffMax,
    falloff01
  );

  const epsilon = MathUtils.lerp(
    mapping.epsilonMin,
    mapping.epsilonMax,
    softening01
  );

  const maxAccel = MathUtils.lerp(
    mapping.maxAccelMin,
    mapping.maxAccelMax,
    maxAccel01
  );
  const repelMaxAccel = maxAccel * repel01;

  return { strengthK, repelMaxAccel, coreRadius, falloffExp, epsilon, maxAccel };
};

export const createGravityFieldForce = <Node extends KinematicVector3Like>(
  options: GravityFieldForceOptions<Node>
): D3Force<Node> => {
  let nodes: Node[] = [];

  const getNodeInfluence01 =
    options.getNodeInfluence01 ?? (() => 1);

  const force: D3Force<Node> = (alpha: number) => {
    if (options.enabled === false) return;
    if (options.sinks.length === 0) return;

    const { strengthK, repelMaxAccel, coreRadius, falloffExp, epsilon, maxAccel } =
      resolveFieldParams(options);
    const alphaScale = Math.max(0.08, alpha);

    for (const node of nodes) {
      if (
        node.fx !== undefined ||
        node.fy !== undefined ||
        node.fz !== undefined
      ) {
        continue;
      }

      const x = node.x ?? 0;
      const y = node.y ?? 0;
      const z = node.z ?? 0;

      const nodeId = options.getNodeId(node);

      let ax = 0;
      let ay = 0;
      let az = 0;

      for (const sink of options.sinks) {
        if (sink.filter && !sink.filter(node)) continue;

        const sinkWeight = sink.weight ? sink.weight(node) : 1;
        if (sinkWeight <= 0) continue;

        const sinkStrength01 = MathUtils.clamp(sink.strength01, 0, 1);
        if (sinkStrength01 <= 0) continue;

        const nodeInfluence = MathUtils.clamp(
          getNodeInfluence01(nodeId, sink.id),
          0,
          1
        );
        if (nodeInfluence <= 0) continue;

        const dx = sink.position.x - x;
        const dy = sink.position.y - y;
        const dz = sink.position.z - z;
        const r2 = dx * dx + dy * dy + dz * dz;
        const r = Math.sqrt(r2);
        if (!Number.isFinite(r)) continue;

        // Direction is normalized by `r`, not `r + epsilon` (epsilon only softens the
        // magnitude). Normalizing direction with `r + epsilon` would add ~1 extra power
        // of distance into the final vector, weakening the field at typical scene scales.
        const safeR = Math.max(1e-6, r);
        const ux = dx / safeR;
        const uy = dy / safeR;
        const uz = dz / safeR;

        // Continuous attraction (always-on).
        const softenedDistance = r + epsilon;
        const falloff = softenedDistance ** falloffExp;
        const attractMag = (strengthK * sinkStrength01 * sinkWeight * nodeInfluence) / Math.max(1e-6, falloff);

        ax += attractMag * ux;
        ay += attractMag * uy;
        az += attractMag * uz;

        // Soft repulsion core: push outward when inside the core radius.
        if (repelMaxAccel > 0 && coreRadius > 0 && r < coreRadius) {
          const t = 1 - r / coreRadius; // 1 at center, 0 at boundary
          const repelMag = repelMaxAccel * sinkStrength01 * sinkWeight * nodeInfluence * t;
          ax -= repelMag * ux;
          ay -= repelMag * uy;
          az -= repelMag * uz;
        }
      }

      const len = Math.sqrt(ax * ax + ay * ay + az * az);
      if (!Number.isFinite(len) || len === 0) continue;

      const cappedScale = maxAccel > 0 ? Math.min(1, maxAccel / len) : 1;

      // Pure 3D pull; flattening (if a projection frame is active) is owned
      // solely by the always-last plane-projection constraint, never by this force.
      node.vx = (node.vx ?? 0) + alphaScale * ax * cappedScale;
      node.vy = (node.vy ?? 0) + alphaScale * ay * cappedScale;
      node.vz = (node.vz ?? 0) + alphaScale * az * cappedScale;
    }
  };

  force.initialize = (nextNodes: Node[]) => {
    nodes = nextNodes;
  };

  return force;
};
