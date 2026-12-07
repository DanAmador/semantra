import type { ForceSpec } from "./forceEngine/types";

export function getForceSpecParams<TParams>(
  specs: readonly ForceSpec[],
  id: string
): TParams | null {
  const spec = specs.find((s) => s.id === id);
  if (!spec || !spec.params) {
    return null;
  }
  return spec.params as TParams;
}
