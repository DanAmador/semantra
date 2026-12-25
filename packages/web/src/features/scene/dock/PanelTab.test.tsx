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
import { GROUP_ACTIONS_PX, tabsFit, tabIcon, TAB_TITLES } from "./tabTitles";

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

const makeHeaderProps = (overrides?: {
  id?: string;
  title?: string;
  groupId?: string;
  width?: number;
  panels?: Array<{ id: string; title: string }>;
  activePanelId?: string;
}) => {
  const close = vi.fn();
  const dispose = vi.fn();
  const id = overrides?.id ?? "node-details";
  const title = overrides?.title ?? "Inspector";
  const groupId = overrides?.groupId ?? "desktop-group";
  const width = overrides?.width ?? 420;
  const panels = overrides?.panels ?? [{ id, title }];
  let activeId = overrides?.activePanelId ?? id;
  const activeListeners: Array<() => void> = [];
  const group = {
    id: groupId,
    width,
    panels,
    get activePanel() {
      return panels.find((panel) => panel.id === activeId);
    },
    api: {
      onDidActivePanelChange: (listener: () => void) => {
        activeListeners.push(listener);
        return { dispose };
      },
    },
  };
  const props = {
    api: {
      id,
      title,
      get isActive() {
        return activeId === id;
      },
      group,
      close,
      onDidTitleChange: () => ({ dispose }),
      onDidDimensionsChange: () => ({ dispose }),
      onDidGroupChange: () => ({ dispose }),
      onDidActiveChange: (listener: () => void) => {
        activeListeners.push(listener);
        return { dispose };
      },
    },
    containerApi: {
      onDidLayoutChange: () => ({ dispose }),
    },
    params: {},
  } as unknown as IDockviewPanelHeaderProps;
  const setActivePanel = (nextId: string) => {
    activeId = nextId;
    activeListeners.forEach((listener) => listener());
  };
  return { props, close, setActivePanel };
};

describe("a Panel's tab is never cut mid-word (237, ui-audit/328)", () => {
  it("counts the real width of the two 32 px group action buttons", () => {
    expect(GROUP_ACTIONS_PX).toBe(74);
  });
  it("at 240 px with three tabs the other words give way to icons", () => {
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

  it("in a 240 px group of three Panels the front tab shows icon and word and the others their icon", () => {
    const panels = [
      { id: "datasets", title: "Datasets" },
      { id: "connector-library", title: "Library" },
      { id: "hierarchy-explorer", title: "Queries" },
    ];
    const tabs = panels.map((panel) =>
      makeHeaderProps({
        id: panel.id,
        title: panel.title,
        groupId: "narrow-group",
        width: 240,
        panels,
        activePanelId: "hierarchy-explorer",
      }),
    );

    const { container } = render(
      <div>
        {tabs.map((tab, index) => (
          <div key={panels[index].id} data-testid={`tab-${panels[index].id}`}>
            <PanelTab {...tab.props} />
          </div>
        ))}
      </div>,
    );

    // Front tab ("Queries") shows icon + word.
    const frontTab = container.querySelector<HTMLElement>('[data-testid="tab-hierarchy-explorer"]')!;
    const frontContent = frontTab.querySelector<HTMLElement>(".dv-default-tab-content")!;
    expect(frontContent.textContent).toBe("Queries");
    expect(frontContent.querySelector("svg")).not.toBeNull();
    expect(frontTab.querySelector("[data-icon-only-tab]")).toBeNull();

    // Inactive tabs ("Datasets" and "Library") drop to icons only, with their name as tooltip and aria-label.
    for (const [id, label] of [
      ["datasets", "Datasets"],
      ["connector-library", "Library"],
    ]) {
      const inactiveTab = container.querySelector<HTMLElement>(`[data-testid="tab-${id}"]`)!;
      const content = inactiveTab.querySelector<HTMLElement>(".dv-default-tab-content")!;
      expect(content.textContent).toBe("");
      expect(content.querySelector("svg")).not.toBeNull();
      expect(content.getAttribute("aria-label")).toBe(label);
      expect(content.getAttribute("title")).toBe(label);
      expect(inactiveTab.querySelector("[data-icon-only-tab]")).not.toBeNull();
    }

    // Switching the front Panel moves the word to the newly active tab.
    act(() => {
      tabs.forEach((tab) => tab.setActivePanel("datasets"));
    });
    expect(
      container.querySelector('[data-testid="tab-datasets"] .dv-default-tab-content')?.textContent,
    ).toBe("Datasets");
    expect(
      container.querySelector('[data-testid="tab-hierarchy-explorer"] .dv-default-tab-content')?.textContent,
    ).toBe("");
  });

  it("in a real DockviewReact group of three Panels at 240 px, the front tab keeps icon and word", () => {
    let dockApi: DockviewApi | null = null;
    const Stub = () => <div />;
    const components = {
      datasets: Stub,
      "connector-library": Stub,
      "hierarchy-explorer": Stub,
    };
    const { container } = render(
      <div style={{ width: 240, height: 400 }}>
        <DockviewReact
          theme={DOCK_THEME}
          components={components}
          defaultTabComponent={PanelTab}
          onReady={({ api }) => {
            dockApi = api;
            api.layout(240, 400);
            api.addPanel({ id: "datasets", component: "datasets", title: "Datasets" });
            api.addPanel({ id: "connector-library", component: "connector-library", title: "Library" });
            api.addPanel({ id: "hierarchy-explorer", component: "hierarchy-explorer", title: "Queries" });
            api.layout(240, 400);
          }}
        />
      </div>,
    );

    expect(dockApi).not.toBeNull();
    const tabContents = [...container.querySelectorAll<HTMLElement>(".dv-default-tab-content")];
    expect(tabContents).toHaveLength(3);
    expect(tabContents.map((el) => el.textContent)).toEqual(["", "", "Queries"]);
    expect(tabContents[0].getAttribute("aria-label")).toBe("Datasets");
    expect(tabContents[1].getAttribute("aria-label")).toBe("Library");
    expect(tabContents[2].querySelector("svg")).not.toBeNull();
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
