// @vitest-environment jsdom
import { render, screen, cleanup, fireEvent, within, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Stub live-scene counts: kinds present.
const availableByKind = new Map<string, number>();
vi.mock("@/features/scene/hooks/useSourceTypeCounts", () => ({
  useSourceTypeCounts: () => ({ availableByKind, inWorldCounts: {} }),
}));

// Mock the ontology schema store
vi.mock("@/entities/ontology/model", () => ({
  useOntologySchemaStore: (selector: (s: unknown) => unknown) =>
    selector({
      getNodeColor: (kind: string) =>
        ({ human: "#3b82f6", city: "#ef4444", film: "#10b981" })[kind] ?? "#94a3b8",
      nodeColorMap: { human: "#3b82f6", city: "#ef4444", film: "#10b981" },
      nodeTags: new Set(["human", "city"]),
      linkTags: new Set(["depicts"]),
    }),
}));

// Mock query store actions and selectors
const mockSetNodeKindActive = vi.fn();
const mockSetAllNodeKindsActive = vi.fn();
const mockSetLinkKindActive = vi.fn();
const mockSetAllLinkKindsActive = vi.fn();
const mockTogglePruneOrphans = vi.fn();

let mockInactiveNodeKinds = new Set<string>();
let mockInactiveLinkKinds = new Set<string>();
let mockPruneOrphans = false;

vi.mock("@/entities/ontology/store/ontologyQueryStore", () => ({
  useOntologyQueryStore: (selector: (s: unknown) => unknown) =>
    selector({
      setNodeKindActive: mockSetNodeKindActive,
      setAllNodeKindsActive: mockSetAllNodeKindsActive,
      setLinkKindActive: mockSetLinkKindActive,
      setAllLinkKindsActive: mockSetAllLinkKindsActive,
      togglePruneOrphans: mockTogglePruneOrphans,
    }),
  selectInactiveNodeKinds: () => mockInactiveNodeKinds,
  selectInactiveLinkKinds: () => mockInactiveLinkKinds,
  selectPruneOrphans: () => mockPruneOrphans,
}));

vi.mock("@/entities/query/lib/useQueryProjection", () => ({
  useQueryProjection: (selector: (queries: unknown) => unknown) => selector([]),
}));

// Mock the ontology preview store
const mockSetPreview = vi.fn();
const mockClearPreview = vi.fn();
vi.mock("@/entities/ontology/store/ontologyPreviewStore", () => ({
  useOntologyPreviewStore: (selector: (s: unknown) => unknown) =>
    selector({
      setPreview: mockSetPreview,
      clearPreview: mockClearPreview,
    }),
}));

// Mock the graph store
const mockForEachEdge = vi.fn();
const mockGetLiveSubgraphForKinds = vi.fn().mockReturnValue({ nodes: [], edges: [] });
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: (selector: (s: unknown) => unknown) =>
    selector({
      brain: {
        graph: {
          forEachEdge: mockForEachEdge,
        },
        getLiveSubgraphForKinds: mockGetLiveSubgraphForKinds,
      },
    }),
}));

// The Groups tab's body is tested on its own (`GroupsFilter.test.tsx`); here only the card's tab.
let mockGroupingLine: { id: string } | undefined;
vi.mock("@/features/shell/console/GroupsFilter", () => ({
  GroupsFilter: () => <div>groups body</div>,
  resultForLine: () => undefined,
  useShownGroupingLine: () => mockGroupingLine,
}));
vi.mock("@/features/shell/console/useLineGroupCount", () => ({ useLineGroupCount: () => 11 }));
vi.mock("@/features/scene/derivation/groupings/useActiveGroupings", () => ({ useActiveGroupings: () => ({}) }));

import { KindLegend } from "./KindLegend";

import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { SCENE_CHROME_MUTED_COLOR, SCENE_NODE_TYPE_PALETTE, SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { DEFAULT_SCENE_LOOK } from "@/features/scene/graph/style/sceneLook";
import { useSceneChromeStore } from "@/features/shell/zones/sceneChromeStore";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useThemeStore } from "@/shared/lib/theme/themeStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

/** `#rrggbb` as jsdom serialises a style colour. */
const hexToRgb = (hex: string): string => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};

installCommandPaletteDom();

beforeEach(() => {
  useGraphVisualStyleStore.getState().hydrate(null, { look: undefined });
  useSelectionStore.getState().clear();
  useSceneChromeStore.setState({ filtersOpen: false, filtersOpenPhone: false });
  mockGroupingLine = undefined;
  mockInactiveNodeKinds = new Set<string>();
  mockInactiveLinkKinds = new Set<string>();
  mockPruneOrphans = false;
  availableByKind.set("human", 20);
  availableByKind.set("city", 5);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  availableByKind.clear();
});

describe("KindLegend height caps (scene-ux: from the Scene's height)", () => {
  it("caps the card and its lists from --scene-h, not the window's height", () => {
    renderExpanded();

    const card = document.querySelector('[data-tour-anchor="filters"]') as HTMLElement;
    expect(card.className).toContain("var(--scene-h");
    expect(card.className).not.toContain("70vh");

    const nodesList = screen.getByText("human").closest("ul") as HTMLElement;
    expect(nodesList.className).toContain("var(--scene-h");
    expect(nodesList.className).not.toContain("40vh");
  });
});


const OPEN_FILTERS = "Filters. Open the Filters";

// DX31: the legend boots folded (open, it overlapped the Scene Queries panel at the default
// layout). Interactive tests open it first, which also pins the folded default.
const renderExpanded = () => {
  render(<KindLegend />);
  fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
};

describe("a kind no node has any more (311)", () => {
  // The schema still names "city" (the mock above); no node is one.
  beforeEach(() => {
    availableByKind.delete("city");
  });

  it("gets no row in a host pane", () => {
    const undo = setHost({ ...browserHost, preferredLayout: "thin" });
    renderExpanded();
    expect(screen.getByText("human")).not.toBeNull();
    expect(screen.queryByText("city")).toBeNull();
    undo();
  });

  it("keeps its row in a host pane while it is switched off, the way to switch it on again", () => {
    const undo = setHost({ ...browserHost, preferredLayout: "thin" });
    mockInactiveNodeKinds = new Set(["city"]);
    render(<KindLegend />);
    fireEvent.click(screen.getByRole("button", { name: "Filters, 1 hidden. Open the Filters" }));
    expect(screen.getByText("city")).not.toBeNull();
    undo();
  });

  it("keeps its row in the web app", () => {
    renderExpanded();
    expect(screen.getByText("city")).not.toBeNull();
  });
});

describe("KindLegend Consolidated Filters Panel", () => {
  it("is folded by default: one Shapes button carrying the filters tour anchor (DX31, R12)", () => {
    render(<KindLegend />);

    const button = screen.getByRole("button", { name: OPEN_FILTERS });
    expect(button.querySelector("svg.lucide-shapes")).not.toBeNull();
    expect(button.getAttribute("data-tour-anchor")).toBe("filters");
    expect(button.getAttribute("title")).toBe("Open the Filters");
    expect(button.textContent).toBe("");
    expect(screen.queryByText("human")).toBeNull();
    expect(document.querySelectorAll('[data-tour-anchor="filters"]')).toHaveLength(1);
  });

  it("names the node kinds filtered out, and counts only those (F34)", () => {
    mockInactiveNodeKinds = new Set(["city"]);
    mockInactiveLinkKinds = new Set(["depicts"]);
    render(<KindLegend />);

    const button = screen.getByRole("button", { name: "Filters, 1 hidden. Open the Filters" });
    expect(button.textContent).toBe("1");
  });

  it("keeps the phone's 48 px target when folded", () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      render(<KindLegend />);
      expect(screen.getByRole("button", { name: OPEN_FILTERS }).className).toContain("h-12");
    } finally {
      // @ts-expect-error jsdom has no matchMedia; restore the absence.
      delete window.matchMedia;
    }
  });

  // Ticket semantra/scene-ux/095: a desktop choice stored in the same browser must not open the card over a phone's Scene.
  describe("on a phone", () => {
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes("max-width"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      // @ts-expect-error jsdom has no matchMedia; restore the absence.
      delete window.matchMedia;
    });

    it("starts folded even when the desktop card was left open, and opens on a tap", () => {
      useSceneChromeStore.setState({ filtersOpen: true });
      render(<KindLegend />);
      expect(screen.queryByText("human")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
      expect(screen.getByText("human")).toBeTruthy();
    });

    it("keeps its own choice apart from the desktop's", () => {
      render(<KindLegend />);
      fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
      expect(useSceneChromeStore.getState()).toEqual(expect.objectContaining({ filtersOpen: false, filtersOpenPhone: true }));
      cleanup();
      render(<KindLegend />);
      expect(screen.getByText("human")).toBeTruthy();
    });
  });

  it("is unchanged on desktop: the desktop choice rules and a phone's choice does not count", () => {
    useSceneChromeStore.setState({ filtersOpenPhone: true });
    render(<KindLegend />);
    expect(screen.queryByText("human")).toBeNull();
    cleanup();
    useSceneChromeStore.setState({ filtersOpen: true, filtersOpenPhone: false });
    render(<KindLegend />);
    expect(screen.getByText("human")).toBeTruthy();
  });

  it("opens to a card of at most 280 px that never outgrows its column", () => {
    renderExpanded();
    const card = document.querySelector('[data-tour-anchor="filters"]') as HTMLElement;
    expect(card.className).toContain("w-[min(280px,100%)]");
  });

  it("remembers the fold in the store, per browser", () => {
    renderExpanded();
    expect(useSceneChromeStore.getState().filtersOpen).toBe(true);
    cleanup();
    render(<KindLegend />);
    expect(screen.getByText("human")).toBeTruthy();
  });

  // Ticket 073: with no query bar to give way to, the card opens at any width, and only the person folds it.
  it("opens at any width and writes only its own fold", () => {
    render(
      <SceneFitProvider value={fitForWidth(17.25)}>
        <KindLegend />
      </SceneFitProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
    expect(useSceneChromeStore.getState()).toEqual(expect.objectContaining({ filtersOpen: true }));
    expect(screen.getByText("human")).toBeTruthy();
  });

  it("renders present node kinds with swatches", () => {
    renderExpanded();

    expect(screen.getByText("Nodes (2)")).toBeTruthy();
    expect(screen.getByText("Links (1)")).toBeTruthy();
    expect(screen.getByText("human")).toBeTruthy();
    expect(screen.getByText("city")).toBeTruthy();
  });

  it("toggles active/inactive node kinds on click", () => {
    renderExpanded();

    const humanBtn = screen.getByTitle("Hide human (20)");
    fireEvent.click(humanBtn);

    expect(mockSetNodeKindActive).toHaveBeenCalledWith("human", false);
  });

  it("handles preview highlights on hover", () => {
    renderExpanded();

    const humanBtn = screen.getByTitle("Hide human (20)");
    fireEvent.mouseEnter(humanBtn);

    expect(mockGetLiveSubgraphForKinds).toHaveBeenCalledWith({ nodeKinds: ["human"] });
    expect(mockSetPreview).toHaveBeenCalled();

    fireEvent.mouseLeave(humanBtn);
    expect(mockClearPreview).toHaveBeenCalled();
  });

  it("folds from the header's button and opens again", () => {
    renderExpanded();

    expect(screen.getByText("human")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Fold the Filters" }));

    expect(screen.queryByText("human")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
    expect(screen.getByText("human")).toBeTruthy();
  });

  // Final review F7: a fold or an unfold never drops the keyboard on <body>.
  it("folding focuses the folded icon, which says it is collapsed, and unfolding focuses the card's first tab", () => {
    renderExpanded();
    fireEvent.click(screen.getByRole("button", { name: "Fold the Filters" }));
    const folded = screen.getByRole("button", { name: OPEN_FILTERS });
    expect(document.activeElement).toBe(folded);
    expect(folded.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(folded);
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Nodes/ }));
  });

  it("switches to Links tab and toggles link kinds", () => {
    mockForEachEdge.mockImplementation((cb) => {
      cb("edge-1", { type: "depicts" });
    });

    renderExpanded();

    const linksTab = screen.getByText("Links (1)");
    fireEvent.click(linksTab);

    expect(screen.getByText("depicts")).toBeTruthy();

    const depictsBtn = screen.getByTitle("Hide depicts (1)");
    fireEvent.click(depictsBtn);

    expect(mockSetLinkKindActive).toHaveBeenCalledWith("depicts", false);
  });

  it("handles prune orphans click under Links tab", () => {
    renderExpanded();

    const linksTab = screen.getByText("Links (1)");
    fireEvent.click(linksTab);

    const pruneBtn = screen.getByTitle("Prune orphans: hide nodes left with no visible link");
    fireEvent.click(pruneBtn);

    expect(mockTogglePruneOrphans).toHaveBeenCalled();
  });

  it("has no Groups tab while Group is off", () => {
    renderExpanded();
    expect(screen.queryByRole("tab", { name: "Groups" })).toBeNull();
  });

  it("while Group is on, opens the Groups in a Groups tab, and the folded icon counts no Groups (F34)", () => {
    mockGroupingLine = { id: "grouping:1" };
    render(<KindLegend />);
    expect(screen.queryByText(/groups/)).toBeNull();
    expect(screen.getByRole("button", { name: OPEN_FILTERS }).textContent).toBe("");

    fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
    const tab = screen.getByRole("tab", { name: "Groups" });
    expect(tab.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(tab);
    expect(screen.getByText("groups body")).toBeTruthy();
    expect(screen.queryByText("human")).toBeNull();
  });

  it("falls back to Nodes when Group goes off on the Groups tab", () => {
    mockGroupingLine = { id: "grouping:1" };
    const view = render(<KindLegend />);
    fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
    fireEvent.click(screen.getByRole("tab", { name: "Groups" }));
    mockGroupingLine = undefined;
    view.rerender(<KindLegend />);
    expect(screen.getByText("human")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Nodes (2)" }).getAttribute("aria-selected")).toBe("true");
  });

  it("renders a colour swatch for each kind row that changes its colour", () => {
    renderExpanded();
    expect(screen.getByTitle("Change the colour of human")).toBeTruthy();
    expect(screen.getByTitle("Change the colour of city")).toBeTruthy();
  });
});

// Scene chrome R18, R19: a row's menu carries what the Visual Style Panel did.
const look = () => useGraphVisualStyleStore.getState().look;
const menuOf = (name: string) => screen.getByRole("dialog", { name });
const rightClick = (element: HTMLElement) =>
  act(() => {
    element.closest("[data-row-menu]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
const slider = (menu: HTMLElement, name: string) => within(menu).getByRole("slider", { name });
const Keyboard = () => {
  useKeyboardAdapter();
  return null;
};

describe("a kind row's menu", () => {
  it("opens on a right-click with the name and count, Hide, Show only, Colour, Size and Opacity", () => {
    renderExpanded();
    rightClick(screen.getByText("human"));
    const menu = menuOf("human options");
    expect(within(menu).getByText("human")).toBeTruthy();
    expect(within(menu).getByText("20")).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "Hide human" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "Show only human" })).toBeTruthy();
    const colours = within(menu).getByRole("group", { name: "Colour" });
    // Eight ready colours, named by their hex, and "Custom colour" beside them.
    expect(within(colours).getAllByRole("button", { name: /^#[0-9a-f]{6}$/i })).toHaveLength(8);
    for (const hex of SCENE_NODE_TYPE_PALETTE) expect(within(colours).getByRole("button", { name: hex })).toBeTruthy();
    expect(within(menu).getByText("Custom colour")).toBeTruthy();
    expect(slider(menu, "Size")).toBeTruthy();
    expect(slider(menu, "Opacity")).toBeTruthy();
    expect(within(menu).queryByRole("button", { name: "Reset this kind's look" })).toBeNull();
  });

  it("Hide and Show only write the kind filters", () => {
    renderExpanded();
    rightClick(screen.getByText("human"));
    fireEvent.click(within(menuOf("human options")).getByRole("button", { name: "Hide human" }));
    expect(mockSetNodeKindActive).toHaveBeenCalledWith("human", false);
    expect(screen.queryByRole("dialog", { name: "human options" })).toBeNull();

    rightClick(screen.getByText("human"));
    fireEvent.click(within(menuOf("human options")).getByRole("button", { name: "Show only human" }));
    expect(mockSetAllNodeKindsActive).toHaveBeenCalledWith(["city"], false);
    expect(mockSetNodeKindActive).toHaveBeenLastCalledWith("human", true);
    // The target is shown before the others are hidden: never an all-hidden Scene in between.
    expect(mockSetNodeKindActive.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      mockSetAllNodeKindsActive.mock.invocationCallOrder.at(-1)!
    );
  });

  it("says Show for a kind that is hidden", () => {
    mockInactiveNodeKinds = new Set(["human"]);
    render(<KindLegend />);
    fireEvent.click(screen.getByRole("button", { name: "Filters, 1 hidden. Open the Filters" }));
    rightClick(screen.getByText("human"));
    fireEvent.click(within(menuOf("human options")).getByRole("button", { name: "Show human" }));
    expect(mockSetNodeKindActive).toHaveBeenCalledWith("human", true);
  });

  it("picking a swatch sets the kind's colour; Size and Opacity write its look", () => {
    renderExpanded();
    rightClick(screen.getByText("human"));
    const menu = menuOf("human options");
    fireEvent.click(within(menu).getByRole("button", { name: SCENE_NODE_TYPE_PALETTE[2] }));
    expect(look().node.kinds.human).toEqual({ color: SCENE_NODE_TYPE_PALETTE[2] });

    fireEvent.keyDown(slider(menu, "Size"), { key: "ArrowRight" });
    expect(look().node.kinds.human?.size).toBeCloseTo(1.05, 5);
    fireEvent.keyDown(slider(menu, "Opacity"), { key: "ArrowLeft" });
    expect(look().node.kinds.human?.opacity).toBeCloseTo(0.95, 5);
    expect(look().node.size).toBe(1);
  });

  it("Reset this kind's look shows once it has one, and drops it", () => {
    useGraphVisualStyleStore.getState().setKindLook("human", { size: 2 });
    renderExpanded();
    rightClick(screen.getByText("human"));
    fireEvent.click(within(menuOf("human options")).getByRole("button", { name: "Reset this kind's look" }));
    expect(look().node.kinds).toEqual({});
  });

  it("wears its colour as a swatch button that opens the picker, in place of the dot", () => {
    renderExpanded();
    const row = screen.getByText("human").closest("li")!;
    const swatch = within(row).getByRole("button", { name: "Colour of human" });
    expect(swatch.getAttribute("data-swatch")).not.toBeNull();
    fireEvent.click(swatch);
    expect(screen.getByRole("dialog", { name: "Colour of human" })).toBeTruthy();
  });

  it("has a ⋯ button named for the row", () => {
    renderExpanded();
    fireEvent.click(screen.getByRole("button", { name: "city options" }));
    expect(menuOf("city options")).toBeTruthy();
  });
});

describe("a relation row's menu", () => {
  const openLinks = () => {
    renderExpanded();
    fireEvent.click(screen.getByText("Links (1)"));
  };

  it("opens on Shift+F10 on the focused row; Escape closes it, focus returns, the selection stays", async () => {
    useSelectionStore.getState().applyNodes(new Set(["n1"]));
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(
      <>
        <Keyboard />
        <KindLegend />
      </>
    );
    fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
    fireEvent.click(screen.getByText("Links (1)"));

    const row = screen.getByTitle("Hide depicts (1)");
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    const menu = menuOf("depicts options");
    expect(within(menu).getByRole("button", { name: "Hide depicts" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "Show only depicts" })).toBeTruthy();
    expect(within(menu).getByRole("group", { name: "Colour" })).toBeTruthy();
    expect(slider(menu, "Width")).toBeTruthy();
    expect(slider(menu, "Opacity")).toBeTruthy();

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    // The Scene's Escape row left the key to the menu: no clear intent, selection intact.
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "depicts options" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(useSelectionStore.getState().nodes.has("n1")).toBe(true);
    dispatch.mockRestore();
  });

  it("writes the relation's colour, width and opacity, and Reset drops them", () => {
    openLinks();
    rightClick(screen.getByText("depicts"));
    const menu = menuOf("depicts options");
    fireEvent.click(within(menu).getByRole("button", { name: SCENE_NODE_TYPE_PALETTE[0] }));
    fireEvent.keyDown(slider(menu, "Width"), { key: "ArrowRight" });
    expect(look().link.relations.depicts).toEqual({ color: SCENE_NODE_TYPE_PALETTE[0], width: 1.05 });
    fireEvent.click(within(menu).getByRole("button", { name: "Reset this relation's look" }));
    expect(look().link.relations).toEqual(DEFAULT_SCENE_LOOK.link.relations);
  });

  it("wears its colour as a swatch button in place of the dot, and keeps it filled and dimmed while hidden", () => {
    mockInactiveLinkKinds = new Set(["depicts"]);
    useGraphVisualStyleStore.getState().setRelationLook("depicts", { color: "#aa3366" });
    openLinks();
    const row = screen.getByText("depicts").closest("li")!;
    const swatch = within(row).getByRole("button", { name: "Colour of depicts" });
    expect(swatch.style.backgroundColor).toBe("rgb(170, 51, 102)");
    expect(swatch.parentElement!.className).toContain("opacity-35");
    fireEvent.click(swatch);
    expect(screen.getByRole("dialog", { name: "Colour of depicts" })).toBeTruthy();
  });

  it("a hidden relation with no colour of its own wears the muted chrome, as a hidden kind does (F11)", () => {
    mockInactiveLinkKinds = new Set(["depicts"]);
    openLinks();
    const swatch = within(screen.getByText("depicts").closest("li")!).getByRole("button", { name: "Colour of depicts" });
    expect(swatch.style.backgroundColor).toBe(hexToRgb(SCENE_CHROME_MUTED_COLOR));
  });

  it("an uncoloured relation wears the Scene's edge ink for the theme, light and dark (F11)", () => {
    for (const theme of ["light", "dark"] as const) {
      useThemeStore.setState({ theme });
      const { unmount } = render(
        <SceneFitProvider value={fitForWidth(80)}>
          <KindLegend />
        </SceneFitProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: OPEN_FILTERS }));
      fireEvent.click(screen.getByText("Links (1)"));
      const swatch = within(screen.getByText("depicts").closest("li")!).getByRole("button", { name: "Colour of depicts" });
      expect(swatch.style.backgroundColor, theme).toBe(hexToRgb(SCENE_THEMES[theme].edge.rest));
      unmount();
      useSceneChromeStore.setState({ filtersOpen: false });
    }
    useThemeStore.setState({ theme: "light" });
  });

  it("Show only shows the relation before it hides the others, so the Scene is never all hidden (F11)", () => {
    mockForEachEdge.mockImplementation((cb) => {
      cb("edge-1", { type: "depicts" });
      cb("edge-2", { type: "cites" });
    });
    renderExpanded();
    fireEvent.click(screen.getByText("Links (2)"));
    rightClick(screen.getByText("depicts"));
    fireEvent.click(within(menuOf("depicts options")).getByRole("button", { name: "Show only depicts" }));
    expect(mockSetLinkKindActive).toHaveBeenCalledWith("depicts", true);
    expect(mockSetAllLinkKindsActive).toHaveBeenCalledWith(["cites"], false);
    expect(mockSetLinkKindActive.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      mockSetAllLinkKindsActive.mock.invocationCallOrder.at(-1)!,
    );
    mockForEachEdge.mockReset();
  });

  it("Hide and Show only write the link filters", () => {
    openLinks();
    rightClick(screen.getByText("depicts"));
    fireEvent.click(within(menuOf("depicts options")).getByRole("button", { name: "Hide depicts" }));
    expect(mockSetLinkKindActive).toHaveBeenCalledWith("depicts", false);
    rightClick(screen.getByText("depicts"));
    fireEvent.click(within(menuOf("depicts options")).getByRole("button", { name: "Show only depicts" }));
    expect(mockSetLinkKindActive).toHaveBeenLastCalledWith("depicts", true);
  });
});

describe("the Nodes and Links tabs' header menus (R19)", () => {
  it("Nodes: every node's Size and Opacity, and Reset sizes and opacities", () => {
    useGraphVisualStyleStore.getState().setLook("node", { size: 2 });
    useGraphVisualStyleStore.getState().setLook("node", { opacity: 0.4 });
    useGraphVisualStyleStore.getState().setKindLook("human", { opacity: 0.5, color: "#aa3366" });
    renderExpanded();
    fireEvent.click(screen.getByRole("button", { name: "Nodes options" }));
    const menu = menuOf("Nodes options");
    fireEvent.keyDown(slider(menu, "Size"), { key: "ArrowRight" });
    expect(look().node.size).toBeCloseTo(2.05, 5);
    expect(slider(menu, "Opacity")).toBeTruthy();
    fireEvent.click(within(menu).getByRole("button", { name: "Reset sizes and opacities" }));
    // Only what the label names: every node's size and opacity. A kind's own look stays.
    expect(look().node.size).toBe(1);
    expect(look().node.opacity).toBe(1);
    expect(look().node.kinds).toEqual({ human: { opacity: 0.5, color: "#aa3366" } });
  });

  it("opens on a right-click of the Show all row too", () => {
    renderExpanded();
    rightClick(screen.getByText("All shown"));
    expect(menuOf("Nodes options")).toBeTruthy();
  });

  it("Links: every link's Colour, Width and Opacity, and Reset", () => {
    useGraphVisualStyleStore.getState().setLook("link", { width: 2, color: "#123456", opacity: 0.6 });
    useGraphVisualStyleStore.getState().setRelationLook("depicts", { opacity: 0.5, color: "#aa3366" });
    renderExpanded();
    fireEvent.click(screen.getByText("Links (1)"));
    fireEvent.click(screen.getByRole("button", { name: "Links options" }));
    const menu = menuOf("Links options");
    expect(within(menu).getByText("Custom colour")).toBeTruthy();
    fireEvent.keyDown(slider(menu, "Width"), { key: "ArrowRight" });
    expect(look().link.width).toBeCloseTo(2.05, 5);
    expect(slider(menu, "Opacity")).toBeTruthy();
    fireEvent.click(within(menu).getByRole("button", { name: "Reset" }));
    // The all-links colour, width and opacity; a relation's own look stays.
    expect(look().link).toMatchObject({ color: null, width: 1, opacity: 1 });
    expect(look().link.relations).toEqual({ ...DEFAULT_SCENE_LOOK.link.relations, depicts: { opacity: 0.5, color: "#aa3366" } });
  });
});
