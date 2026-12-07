// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { dockApiForTests, DockedSceneLayout } from "./DockedSceneLayout";
import { useDockStore } from "./dockStore";
import { useLayoutStore } from "./layoutStore";
import { openPanel } from "./panelCommands";
import { resetSceneProbe } from "./sceneProbe";

// The static demo (R10): the mock is per file, which is why this is its own test file.
vi.mock("@/shared/config/staticMode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/config/staticMode")>()),
  isStaticMode: true,
}));

vi.mock("@/features/scene/SceneSurface", async () => {
  const React = await import("react");
  return { SceneSurface: () => React.createElement("div", { "data-testid": "scene-surface" }) };
});

vi.mock("@/features/scene/dock/panelRegistry", async () =>
  (await import("@/features/scene/dock/__fixtures__/testPanelRegistry")).testPanelRegistry([
    ["node-details", "Inspector"],
    ["hierarchy-explorer", "Scene Queries"],
    ["graph-changes", "Graph Changes"],
  ]),
);

describe("DockedSceneLayout in the static demo (R10)", () => {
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
  beforeEach(() => {
    resetSceneProbe();
    useDockStore.setState({ api: null, pending: [] });
    localStorage.clear();
    useLayoutStore.setState({ active: "inspect", current: null, kept: {} });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens Explore whatever Layout was kept, and autosaves into Explore only", async () => {
    vi.useFakeTimers();
    render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
    const api = dockApiForTests();
    if (!api) throw new Error("dockview never became ready");
    act(() => api.layout(1200, 800));

    expect(api.panels.map((panel) => panel.id)).toEqual(["scene"]);
    expect(useLayoutStore.getState()).toMatchObject({ active: "inspect", current: "explore" });

    act(() => openPanel("node-details"));
    const inspector = api.getPanel("node-details");
    if (!inspector) throw new Error("no Inspector");
    act(() => api.addFloatingGroup(inspector, { width: 300, height: 300 }));
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(300);
    });

    const { kept } = useLayoutStore.getState();
    expect(kept.explore).toBeDefined();
    expect(kept.inspect).toBeUndefined();
  });
});
