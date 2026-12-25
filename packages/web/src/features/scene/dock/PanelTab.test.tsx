// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DockviewReact, type DockviewApi, type IDockviewPanelHeaderProps } from "dockview-react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { DOCK_THEME } from "./dockTheme";
import { ensureSceneGroup } from "./loadLayout";
import { buildPreset } from "./namedLayouts";
import { SCENE_PANEL_ID, THIN_GROUP_ID } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";
import { PanelTab } from "./PanelTab";
import { tabsFit, tabIcon, TAB_TITLES } from "./tabTitles";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(cleanup);

const makeHeaderProps = (overrides?: { id?: string; title?: string; groupId?: string; width?: number }) => {
  const close = vi.fn();
  const dispose = vi.fn();
  const id = overrides?.id ?? "node-details";
  const title = overrides?.title ?? "Inspector";
  const groupId = overrides?.groupId ?? "desktop-group";
  const width = overrides?.width ?? 420;
  const props = {
    api: {
      id,
      title,
      group: { id: groupId, width, panels: [{ id, title }] },
      close,
      onDidTitleChange: () => ({ dispose }),
      onDidDimensionsChange: () => ({ dispose }),
      onDidGroupChange: () => ({ dispose }),
    },
    containerApi: {
      onDidLayoutChange: () => ({ dispose }),
    },
    params: {},
  } as unknown as IDockviewPanelHeaderProps;
  return { props, close };
};

describe("a Panel's tab is never cut mid-word (237)", () => {
  it("at 240 px with three tabs the words give way to icons", () => {
    expect(tabsFit(240, ["Inspector", "Queries", "Datasets"])).toBe(false);
  });
  it("a wide enough group keeps the words", () => {
    expect(tabsFit(420, ["Inspector", "Queries", "Datasets"])).toBe(true);
  });
  it("every Panel has an icon, and an unknown one the generic icon", () => {
    expect(tabIcon("datasets")).toBeDefined();
    expect(tabIcon("some-private-pack")).toBeDefined();
    expect(TAB_TITLES["connector-library"]).toBe("Library");
  });
});

describe("Thin Layout side rail tabs (ui-audit/326)", () => {
  it("renders no close mark, shows icon only with name as tooltip and accessible name, and never closes on click", () => {
    const { props, close } = makeHeaderProps({ id: "node-details", title: "Inspector", groupId: THIN_GROUP_ID, width: 40 });
    const { container } = render(<PanelTab {...props} />);

    expect(container.querySelector(".dv-default-tab-action")).toBeNull();
    const tab = container.querySelector<HTMLElement>("[data-thin-rail-tab]");
    expect(tab).not.toBeNull();
    expect(tab?.getAttribute("title")).toBe("Inspector");

    const content = container.querySelector<HTMLElement>(".dv-default-tab-content");
    expect(content).not.toBeNull();
    expect(content?.getAttribute("title")).toBe("Inspector");
    expect(content?.getAttribute("aria-label")).toBe("Inspector");
    expect(content?.textContent).toBe("");
    expect(content?.querySelector("svg")).not.toBeNull();

    // Clicking anywhere inside the rail tab leaves the Panel open.
    for (const target of [tab, content, content?.querySelector("svg")]) {
      if (!target) continue;
      fireEvent.pointerDown(target, { button: 0 });
      fireEvent.pointerUp(target, { button: 0 });
      fireEvent.click(target);
    }
    expect(close).not.toHaveBeenCalled();
  });

  it("still closes a Thin side rail tab on middle click", () => {
    const { props, close } = makeHeaderProps({ id: "datasets", title: "Datasets", groupId: THIN_GROUP_ID, width: 40 });
    const { container } = render(<PanelTab {...props} />);
    const tab = container.querySelector<HTMLElement>("[data-thin-rail-tab]")!;

    fireEvent.pointerDown(tab, { button: 1 });
    fireEvent.pointerUp(tab, { button: 1 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps the desktop tab's X and closes when clicked", () => {
    const { props, close } = makeHeaderProps({ id: "node-details", title: "Inspector", groupId: "right-group", width: 420 });
    const { container } = render(<PanelTab {...props} />);

    expect(container.querySelector("[data-thin-rail-tab]")).toBeNull();
    const action = container.querySelector<HTMLElement>(".dv-default-tab-action");
    expect(action).not.toBeNull();

    fireEvent.click(container.querySelector<HTMLElement>(".dv-default-tab-content")!);
    expect(close).not.toHaveBeenCalled();

    fireEvent.click(action!);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("in a real Thin Layout built by buildPreset, clicking a rail tab leaves the Panel open and has no close mark", () => {
    let dockApi: DockviewApi | null = null;
    const Stub = () => <div />;
    const panels: PanelDefinition[] = [
      { id: "node-details", label: "Inspector", side: "right", Component: Stub },
      { id: "datasets", label: "Datasets", side: "left", Component: Stub },
    ];
    const components = {
      [SCENE_PANEL_ID]: Stub,
      "node-details": Stub,
      datasets: Stub,
    };
    const { container } = render(
      <div style={{ width: 300, height: 600 }}>
        <DockviewReact
          theme={DOCK_THEME}
          components={components}
          defaultTabComponent={PanelTab}
          onReady={({ api }) => {
            dockApi = api;
            ensureSceneGroup(api);
            buildPreset(api, "thin", panels, new Set(panels.map((p) => p.id)));
          }}
        />
      </div>,
    );

    expect(dockApi).not.toBeNull();
    const api = dockApi!;
    expect(api.getEdgeGroup("right")?.id).toBe(THIN_GROUP_ID);
    const railTabs = container.querySelectorAll<HTMLElement>("[data-thin-rail-tab]");
    expect(railTabs.length).toBe(2);
    for (const railTab of railTabs) {
      expect(railTab.querySelector(".dv-default-tab-action")).toBeNull();
    }

    // Clicking each rail tab keeps every Panel open in the Thin side group.
    act(() => {
      for (const railTab of railTabs) fireEvent.click(railTab);
    });
    expect(api.getPanel("node-details")).toBeDefined();
    expect(api.getPanel("datasets")).toBeDefined();
  });
});
