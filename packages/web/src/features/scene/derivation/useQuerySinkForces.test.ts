import { describe, expect, it } from "vitest";

import { resolveSinkShellFromBindingParams } from "@/features/scene/derivation/useQuerySinkForces";

// Pins the smallest honest seam of the radius-propagation chain (T7): the
// pure mapping `useQuerySinkForces` applies to every attract binding before
// writing the force spec's `shell.radius01`. This is the single place both
// UI surfaces (radial menu → flat `params.radius`, editor pane → nested
// `params.shell.radius01`) must converge — if this mapping regresses to
// flat-only (dropping `params?.shell?.radius01`), the editor slider goes
// silently inert (the historical bug this file's comment at
// useQuerySinkForces.ts documents).
describe("resolveSinkShellFromBindingParams", () => {
  it("resolves the flat radial-menu shape (params.radius) to shell.radius01", () => {
    expect(resolveSinkShellFromBindingParams({ radius: 0.42 })).toEqual({
      radius01: 0.42,
    });
  });

  it("resolves the nested editor shape (params.shell.radius01) to shell.radius01", () => {
    // This is the case that MUST fail if useQuerySinkForces.ts reverts the
    // mapping to flat-only: a nested-only params object with no flat
    // `radius` key has nowhere else to source 0.77 from.
    expect(
      resolveSinkShellFromBindingParams({ shell: { radius01: 0.77 } })
    ).toEqual({ radius01: 0.77 });
  });

  it("prefers the nested editor key over a stale flat key when both are present", () => {
    expect(
      resolveSinkShellFromBindingParams({ radius: 0.2, shell: { radius01: 0.9 } })
    ).toEqual({ radius01: 0.9 });
  });

  it("falls back to the 0.08 default only when neither key is present", () => {
    expect(resolveSinkShellFromBindingParams({})).toEqual({ radius01: 0.08 });
    expect(resolveSinkShellFromBindingParams(undefined)).toEqual({
      radius01: 0.08,
    });
  });

  it("preserves an explicit 0 from either shape (nullish coalescing, not falsy-OR)", () => {
    // The sharp edge: `0 ?? 0.08` is 0, but a regression to `||` would
    // swallow it back to the default. radiusMin (0.0) must round-trip exactly.
    expect(resolveSinkShellFromBindingParams({ radius: 0 })).toEqual({
      radius01: 0,
    });
    expect(resolveSinkShellFromBindingParams({ shell: { radius01: 0 } })).toEqual(
      { radius01: 0 }
    );
  });
});
