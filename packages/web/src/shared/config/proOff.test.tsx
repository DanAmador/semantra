// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));

import "@/entities/query/lib/connectors";
import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { libraryGroups } from "@/features/datasets/library/libraryEntries";

const overview = async () => {
  const { WorkspaceOverview } = await import("@/features/workspace-pages/overview/WorkspaceOverview");
  render(
    <MemoryRouter initialEntries={["/workspace"]}>
      <Routes>
        <Route element={<Outlet context={{ sceneOpen: true }} />}>
          <Route path="/workspace" element={<WorkspaceOverview />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return document.body.textContent ?? "";
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("VITE_PRO=off (#182)", () => {
  it("shows no Pro on the overview, the account menu or the library", async () => {
    vi.stubEnv("VITE_PRO", "off");
    const text = await overview();
    expect(text).toContain("Workspace");
    expect(document.querySelector("[data-upgrade-gate]")).toBeNull();
    expect(screen.getByRole("button", { name: /^Save/ })).toBeTruthy();
    expect(text).not.toMatch(/\bPro\b/);

    const { accountMenuPages } = await import("@/features/account/accountMenuPages");
    const labels = accountMenuPages().map((page) => page.label);
    expect(labels).toEqual(["Workspaces"]);
    expect(labels.join(" ")).not.toMatch(/\bPro\b|billing/i);

    const groups = libraryGroups({ connectors: connectorEntries(), saved: [] });
    expect(groups.map((group) => group.id)).not.toContain("pro");
  });

  it("brings today's behaviour back with it on", async () => {
    vi.stubEnv("VITE_PRO", "on");
    const text = await overview();
    expect(document.querySelector('[data-upgrade-gate="savedWorkspaces"]')).toBeTruthy();
    expect(text).toMatch(/\bPro\b/);
    const { accountMenuPages } = await import("@/features/account/accountMenuPages");
    expect(accountMenuPages().map((page) => page.label)).toContain("Account and billing");
  });
});
