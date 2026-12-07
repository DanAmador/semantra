// @vitest-environment jsdom
import { cleanup, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkspaceStrip } from "./WorkspaceStrip";

import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

vi.mock("@/features/scene/sequence/CurrentBlockTitle", () => ({
  CurrentBlockTitle: () => <span>Step One query</span>,
}));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null, loading: false }) }));

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

afterEach(cleanup);

/** Ticket quiet-scene/132: the strip is the Workspace menu's button and the current step's title. */
describe("WorkspaceStrip (spec §8, R22)", () => {
  it("is one nav row: the Workspace menu's button, then the current step's title", () => {
    const { container } = render(<WorkspaceStrip />);
    const nav = screen.getByRole("navigation", { name: "Scene" });
    const menu = within(nav).getByRole("button", { name: "Workspace menu" });
    const title = screen.getByText("Step One query");
    expect(menu.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav.className).toContain("flex");
    expect(nav.className).not.toContain("flex-col");
    expect(container.querySelectorAll("nav")).toHaveLength(1);
    // The six controls it had are the menu's or View's now.
    expect(within(nav).getAllByRole("button")).toHaveLength(1);
    expect(within(nav).queryByText("Semantra")).toBeNull();
  });

  it("drops the step title under 37 rem, keeping the menu's button", () => {
    render(
      <SceneFitProvider value={fitForWidth(36.9)}>
        <WorkspaceStrip />
      </SceneFitProvider>,
    );
    expect(screen.queryByText("Step One query")).toBeNull();
    expect(screen.getByRole("button", { name: "Workspace menu" })).toBeTruthy();
  });

  it("keeps the step title inside its own slot so it never paints over the button before it (079)", () => {
    render(<WorkspaceStrip />);
    const slot = screen.getByText("Step One query").parentElement as HTMLElement;
    expect(slot.className).toContain("overflow-hidden");
    expect(slot.className).toContain("min-w-0");
  });
});
