import { describe, expect, it } from "vitest";

import {
  assertScopedWarmIsLocal,
  describeForceLayers,
  isGlobalScope,
} from "./forceLayers";

import { useSimulationConfigStore } from "@/shared/store";
import type { ForceOverlayProvider } from "@/shared/types/simulation";

const provider = (over: Partial<ForceOverlayProvider>): ForceOverlayProvider => ({
  priority: 100,
  getContribution: () => null,
  ...over,
});

describe("ForceLayer invariant (PX8)", () => {
  it("global scope may declare an alpha-raising warm", () => {
    expect(() =>
      assertScopedWarmIsLocal("preset", provider({ scope: { kind: "global" }, warm: { alpha: 0.4, alphaTarget: 0.1 } })),
    ).not.toThrow();
  });

  it("omitted scope defaults to global and is unrestricted", () => {
    expect(() =>
      assertScopedWarmIsLocal("x", provider({ warm: { alpha: 0.4, alphaTarget: 0 } })),
    ).not.toThrow();
  });

  it("scoped layer with keep-alive or none warm is legal", () => {
    for (const warm of ["keep-alive", "none"] as const) {
      expect(() =>
        assertScopedWarmIsLocal("tug", provider({ scope: { kind: "nodeIds", ids: ["a"] }, warm })),
      ).not.toThrow();
    }
  });

  it("scoped layer that declares an alpha-raising warm THROWS", () => {
    expect(() =>
      assertScopedWarmIsLocal("bad", provider({ scope: { kind: "nodeIds", ids: ["a"] }, warm: { alpha: 0.2, alphaTarget: 0 } })),
    ).toThrow(/scoped/i);
    expect(() =>
      assertScopedWarmIsLocal("bad2", provider({ scope: { kind: "queryResult", queryId: "q" }, warm: { alpha: 0, alphaTarget: 0.1 } })),
    ).toThrow(/scoped/i);
  });

  it("scoped layer with a zero-alpha object warm is legal (equivalent to keep-alive)", () => {
    expect(() =>
      assertScopedWarmIsLocal("z", provider({ scope: { kind: "nodeIds", ids: ["a"] }, warm: { alpha: 0, alphaTarget: 0 } })),
    ).not.toThrow();
  });
});

describe("describeForceLayers enumerator (PX8)", () => {
  it("lists id/origin/scope/priority/active for each provider, sorted by priority", () => {
    const providers = new Map<string, ForceOverlayProvider>([
      ["b", provider({ priority: 200, origin: "query", scope: { kind: "queryResult", queryId: "q1" } })],
      ["a", provider({ priority: 50, origin: "interaction", scope: { kind: "nodeIds", ids: ["n"] } })],
    ]);
    const enabled = new Set(["a"]);
    const rows = describeForceLayers(providers, enabled);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]); // priority asc, matching getActiveForceOverlayContributions
    expect(rows[0]).toMatchObject({ id: "a", origin: "interaction", active: true, scope: { kind: "nodeIds" } });
    expect(rows[1]).toMatchObject({ id: "b", origin: "query", active: false });
  });

  it("isGlobalScope treats an omitted scope as global", () => {
    expect(isGlobalScope(undefined)).toBe(true);
    expect(isGlobalScope({ kind: "global" })).toBe(true);
    expect(isGlobalScope({ kind: "nodeIds", ids: [] })).toBe(false);
  });
});

describe("registerForceOverlayProvider enforces the invariant (PX8)", () => {
  it("rejects a scoped provider with an alpha-raising warm", () => {
    expect(() =>
      useSimulationConfigStore.getState().registerForceOverlayProvider("px8-bad", {
        priority: 1,
        scope: { kind: "nodeIds", ids: ["a"] },
        warm: { alpha: 0.3, alphaTarget: 0 },
        getContribution: () => null,
      }),
    ).toThrow(/scoped/i);
  });

  it("accepts a legal scoped keep-alive provider and lists it", () => {
    const unregister = useSimulationConfigStore.getState().registerForceOverlayProvider("px8-ok", {
      priority: 1,
      origin: "interaction",
      scope: { kind: "nodeIds", ids: ["a"] },
      warm: "keep-alive",
      getContribution: () => null,
    });
    expect(
      useSimulationConfigStore.getState().describeForceLayers().some((r) => r.id === "px8-ok"),
    ).toBe(true);
    unregister();
  });
});
