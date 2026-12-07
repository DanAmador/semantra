import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";

const upsertById = (specs: ForceSpec[], next: ForceSpec) => {
  const idx = specs.findIndex((s) => s.id === next.id);
  if (idx >= 0) specs[idx] = next;
  else specs.push(next);
};

export const mergeForceSpecs = (
  baseSpecs: readonly ForceSpec[],
  overlays: readonly ForcePipelineContribution[]
): ForceSpec[] => {
  const specs: ForceSpec[] = [...baseSpecs];

  for (const overlay of overlays) {
    for (const id of overlay.disableForceIds ?? []) {
      const idx = specs.findIndex((s) => s.id === id);
      if (idx >= 0) specs[idx] = { ...specs[idx], enabled: false };
    }

    for (const patch of overlay.patches ?? []) {
      const idx = specs.findIndex((s) => s.id === patch.id);
      if (idx < 0) continue;
      specs[idx] = {
        ...specs[idx],
        enabled: patch.enabled ?? specs[idx].enabled,
        priority: patch.priority ?? specs[idx].priority,
        params: patch.params ?? specs[idx].params,
      };
    }

    for (const contributed of overlay.forceSpecs ?? []) {
      upsertById(specs, contributed);
    }
  }

  // Keep ordering deterministic for debugging/UI.
  specs.sort((a, b) => {
    const pa = a.priority ?? 0;
    const pb = b.priority ?? 0;
    if (pa !== pb) return pb - pa;
    return a.id.localeCompare(b.id);
  });

  return specs;
};
