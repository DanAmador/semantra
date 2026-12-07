import type { Simulation, SimulationLinkDatum, SimulationNodeDatum } from "d3-force-3d";

import type {
  D3Force,
  ForceRegistry,
  ForceRuntimeContext,
  ForceSpec,
} from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { stableSignature as stableParamsSignature } from "@/features/scene/graph/simulation/domain/stableSignature";

export interface CachedForceEntry {
  type: string;
  paramsSignature: string;
  runtimeSignature: string;
  topologyGeneration: number;
  force: D3Force | null;
}

export type ForceInstanceCache = Map<string, CachedForceEntry>;

const callSetter = (
  force: D3Force,
  method: string,
  value: unknown,
): boolean => {
  if (typeof value !== "number") return false;
  const setter = (force as unknown as Record<string, unknown>)[method];
  if (typeof setter !== "function") return false;
  setter.call(force, value);
  return true;
};

const updateMutableForceParams = (
  force: D3Force | null,
  params: Record<string, unknown>,
) => {
  if (!force) return false;
  let handled = false;
  let unhandled = false;
  Object.entries(params).forEach(([key, value]) => {
    if (
      key === "strength" ||
      key === "distance" ||
      key === "distanceMax" ||
      key === "theta" ||
      key === "maxNodes" ||
      key === "iterations"
    ) {
      handled = callSetter(force, key, value) || handled;
    } else {
      unhandled = true;
    }
  });
  return handled && !unhandled;
};

const disposeForce = (force: D3Force | null) => {
  const dispose = (force as unknown as { dispose?: () => void } | null)?.dispose;
  if (typeof dispose === "function") dispose();
};

export const applyForcePipeline = <Node extends SimulationNodeDatum, Link extends SimulationLinkDatum<Node>>(
  sim: Simulation<Node, Link>,
  specs: readonly ForceSpec[],
  registry: ForceRegistry,
  ctx: ForceRuntimeContext,
  cache?: ForceInstanceCache,
  cacheContext: {
    runtimeSignature?: string;
    topologyGeneration?: number;
  } = {},
) => {
  const ordered = [...specs].sort((a, b) => {
    const pa = a.priority ?? 0;
    const pb = b.priority ?? 0;
    if (pa !== pb) return pb - pa;
    return a.id.localeCompare(b.id);
  });
  const nextSpecIds = new Set(ordered.map((spec) => spec.id));

  cache?.forEach((entry, id) => {
    if (nextSpecIds.has(id)) return;
    sim.force(id, null);
    disposeForce(entry.force);
    cache.delete(id);
  });

  for (const spec of ordered) {
    if (!spec.enabled) {
      sim.force(spec.id, null);
      const cached = cache?.get(spec.id);
      if (cached) disposeForce(cached.force);
      cache?.delete(spec.id);
      continue;
    }

    const definition = registry.get(spec.type);
    if (!definition) {
      if (import.meta.env.DEV) {
         
        console.warn(`[Simulation] Unknown force type "${spec.type}" (id="${spec.id}")`);
      }
      continue;
    }

    const paramsSignature = stableParamsSignature(spec.params);
    const runtimeSignature = cacheContext.runtimeSignature ?? "default-runtime";
    const topologyGeneration = cacheContext.topologyGeneration ?? 0;
    const cached = cache?.get(spec.id);
    let nextForce: D3Force | null;
    const runtimeUnchanged =
      cached?.runtimeSignature === runtimeSignature &&
      cached?.topologyGeneration === topologyGeneration;
    if (cached?.type === spec.type && runtimeUnchanged) {
      if (cached.paramsSignature === paramsSignature) {
        nextForce = cached.force;
      } else if (
        updateMutableForceParams(
          cached.force,
          (spec.params ?? {}) as Record<string, unknown>,
        )
      ) {
        cached.paramsSignature = paramsSignature;
        nextForce = cached.force;
      } else {
        disposeForce(cached.force);
        nextForce = definition.createForce(spec.params, ctx);
        cache?.set(spec.id, {
          type: spec.type,
          paramsSignature,
          runtimeSignature,
          topologyGeneration,
          force: nextForce,
        });
      }
    } else {
      if (cached) disposeForce(cached.force);
      nextForce = definition.createForce(spec.params, ctx);
      cache?.set(spec.id, {
        type: spec.type,
        paramsSignature,
        runtimeSignature,
        topologyGeneration,
        force: nextForce,
      });
    }
    const setForce = sim.force as (name: string, force: D3Force | null) => Simulation<Node, Link>;
    setForce(spec.id, nextForce);
  }
};
