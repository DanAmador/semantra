// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { canUse, currentPlan } from "./entitlements";
import { UpgradeGate } from "./UpgradeGate";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("canUse", () => {
  it.each(["savedWorkspaces", "shareLinks", "proConnectors"] as const)("%s: free no, Pro yes", (feature) => {
    expect(canUse(feature, "free")).toBe(false);
    expect(canUse(feature, "pro")).toBe(true);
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

describe("UpgradeGate", () => {
  it("shows the prompt to free and the children to Pro", () => {
    const { rerender } = render(<UpgradeGate feature="savedWorkspaces" plan="free"><button>Save</button></UpgradeGate>);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText(/Pro keeps your Workspaces/)).toBeTruthy();
    rerender(<UpgradeGate feature="savedWorkspaces" plan="pro"><button>Save</button></UpgradeGate>);
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });
});
