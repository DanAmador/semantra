// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import type { DockviewApi } from "dockview-react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { dockApiForTests, DockedSceneLayout } from "./DockedSceneLayout";
import { chooseLayout } from "./namedLayouts";
import { openPanel } from "./panelCommands";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));
vi.mock("@/features/scene/SceneSurface", () => ({ SceneSurface: () => null }));
vi.mock("@/features/scene/dock/panelRegistry", async () =>
  (await import("@/features/scene/dock/__fixtures__/testPanelRegistry")).testPanelRegistry([
    ["node-details", "Inspector"],
    ["hierarchy-explorer", "Scene Queries"],
  ]),
);

/**
 * dockview 8.6.1 behaviours the dock works around (dockStore.ts isPanelShowing, watchDock's fold
 * handler). When an upgrade changes one, this test fails: drop the workaround it names.
 */
describe("dockview 8.6.1 quirks the dock relies on", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(cleanup);

  const thinDock = (): DockviewApi => {
    render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
    const api = dockApiForTests();
    if (!api) throw new Error("dockview never became ready");
    act(() => api.layout(1200, 800));
    act(() => chooseLayout("thin"));
    act(() => openPanel("node-details"));
    return api;
  };

  it("reports a folded edge group's active Panel as visible (isPanelShowing's extra check)", () => {
    const api = thinDock();
    const group = api.getEdgeGroup("right")!;
    act(() => group.collapse());
    expect(group.isCollapsed()).toBe(true);
    expect(api.getPanel("node-details")!.api.isVisible).toBe(true);
  });

  it("fires no layout change when an edge group folds or unfolds (the fold handler's reason)", async () => {
    const api = thinDock();
    const group = api.getEdgeGroup("right")!;
    await act(async () => {
      await Promise.resolve();
    });
    const changed = vi.fn();
    const subscription = api.onDidLayoutChange(changed);
    act(() => group.collapse());
    act(() => group.expand());
    await act(async () => {
      await Promise.resolve();
    });
    subscription.dispose();
    expect(changed).not.toHaveBeenCalled();
  });
});
