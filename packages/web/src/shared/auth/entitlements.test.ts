import { afterEach, describe, expect, it, vi } from "vitest";

import { canUse, currentPlan } from "./entitlements";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("canUse", () => {
  it("Pro connectors: free no, Pro yes", () => {
    expect(canUse("proConnectors", "free")).toBe(false);
    expect(canUse("proConnectors", "pro")).toBe(true);
  });
});

describe("currentPlan", () => {
  it("is free by default, pro by VITE_PLAN, and pro when the build has Pro off", () => {
    expect(currentPlan()).toBe("free");
    vi.stubEnv("VITE_PLAN", "pro");
    expect(currentPlan()).toBe("pro");
    vi.stubEnv("VITE_PLAN", "");
    vi.stubEnv("VITE_PRO", "off");
    expect(currentPlan()).toBe("pro");
  });
});
