import { describe, expect, it } from "vitest";

import { isSceneRoutePath } from "./sceneRoutePath";

describe("isSceneRoutePath", () => {
  it("matches the plain scene route", () => {
    expect(isSceneRoutePath("/scene")).toBe(true);
  });

  // The regression this helper exists for: every /shared/:slug link rendered a
  // blank page because AppShell hid the scene shell on any non-"/scene" path.
  it("matches a shared-scene route", () => {
    expect(isSceneRoutePath("/shared/58f16db76450358a04c37767")).toBe(true);
  });

  it("tolerates a trailing slash on both scene routes", () => {
    expect(isSceneRoutePath("/scene/")).toBe(true);
    expect(isSceneRoutePath("/shared/abc123/")).toBe(true);
  });

  it("does not match non-scene routes", () => {
    for (const path of ["/dashboard", "/sources", "/sources/abc", "/login", "/"]) {
      expect(isSceneRoutePath(path)).toBe(false);
    }
  });

  // `/shared` with no slug is not a route; it must not hold the scene open.
  it("does not match /shared without a slug", () => {
    expect(isSceneRoutePath("/shared")).toBe(false);
    expect(isSceneRoutePath("/shared/")).toBe(false);
  });

  // A nested path under /shared is not a route the router serves either.
  it("does not match a nested path under a shared slug", () => {
    expect(isSceneRoutePath("/shared/abc123/extra")).toBe(false);
  });
});
