import type {
  ForceLayerOrigin,
  ForceLayerScope,
  ForceLayerWarm,
  ForceOverlayProvider,
} from "@/shared/types/simulation";

export const isGlobalScope = (scope: ForceLayerScope | undefined): boolean =>
  scope === undefined || scope.kind === "global";

/** True when the warm intent would raise global alpha (an object with a positive alpha/alphaTarget). */
const warmRaisesGlobalAlpha = (warm: ForceLayerWarm | undefined): boolean =>
  typeof warm === "object" && warm !== null && (warm.alpha > 0 || warm.alphaTarget > 0);

/** A scoped (non-global) force layer may not declare a warm that raises global alpha;
 *  that's a registration error, not a silent visual regression. */
export const assertScopedWarmIsLocal = (
  id: string,
  provider: ForceOverlayProvider,
): void => {
  if (!isGlobalScope(provider.scope) && warmRaisesGlobalAlpha(provider.warm)) {
    throw new Error(
      `ForceLayer "${id}" is scoped (${provider.scope?.kind}) but declares an alpha-raising warm ` +
        `(${JSON.stringify(provider.warm)}). Scoped layers must use "keep-alive" or "none" — ` +
        `raising global alpha would jolt the whole scene (the Wave-1 tug bug). Use a global-scope ` +
        `layer if a global reheat is genuinely intended.`,
    );
  }
};

export interface ForceLayerDescriptor {
  id: string;
  origin: ForceLayerOrigin;
  scope: ForceLayerScope;
  warm: ForceLayerWarm;
  priority: number;
  active: boolean;
}

/** Pure enumeration of the registered force layers, sorted by priority ascending to match apply order. */
export const describeForceLayers = (
  providers: ReadonlyMap<string, ForceOverlayProvider>,
  enabled: ReadonlySet<string>,
): ForceLayerDescriptor[] =>
  Array.from(providers.entries())
    .map(([id, p]) => ({
      id,
      origin: p.origin ?? "system",
      scope: p.scope ?? { kind: "global" as const },
      warm: p.warm ?? "none",
      priority: p.priority,
      active: enabled.has(id),
    }))
    .sort((a, b) => a.priority - b.priority);
