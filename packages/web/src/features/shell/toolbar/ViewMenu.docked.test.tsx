// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

import { ViewMenu } from "./ViewMenu";

import { useDevModeStore } from "@/shared/config/devMode";

describe("View menu in the docked layout (spec §7)", () => {
  beforeEach(() => {
    useDevModeStore.setState({ devMode: false });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // The Arrangement and the Panels list are the corner's (ArrangementMenu, ui-audit/228).
  it("holds no Arrangement, no Panels and no perf switch, in either mode (R33)", () => {
    for (const devMode of [false, true]) {
      useDevModeStore.setState({ devMode });
      render(
        <MemoryRouter>
          <ViewMenu />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "View" }));
      const menu = screen.getByRole("dialog", { name: "View options" });
      expect(screen.queryByRole("radiogroup", { name: "Arrangement" })).toBeNull();
      expect(screen.queryByRole("list", { name: "Panels" })).toBeNull();
      expect(menu.textContent).not.toContain("Reset this");
      // The performance overlay is Settings' (R33), with Developer tools on or off.
      expect(screen.queryByRole("switch", { name: "Toggle performance overlay" })).toBeNull();
      cleanup();
    }
  });
});
