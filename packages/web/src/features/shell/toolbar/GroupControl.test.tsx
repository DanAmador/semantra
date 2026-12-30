// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GroupControl } from "./GroupControl";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { setLiveGrouping, groupingQueries } from "@/entities/query/command/groupingCommands";
import { clearMeaningPending, markMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { noteGroupsQueryId } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import {
  DEFAULT_TERRITORY_REACH,
  selectTerritoryReach,
} from "@/features/scene/graph/view/Graph/Territories/territoryQuery";
import { cancelNoteGroupsRequest, isNoteGroupsRequested } from "@/features/scene/query-explorer/noteGroupsRequest";
import { NOT_COUNTED_YET } from "@/features/shell/console/consoleCopy";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";

// Ten nodes split evenly on `assembly` (a category field: 2 distinct values, under the 40%
// cap) with no path field and no links, so `groupingKeyVocabulary` offers exactly five keys:
// the `assembly` field, the three algorithms (louvain, components, k-core, #126) and the
// number of links every Dataset gets (a Graph fact, #216). Deterministic, unlike a scene that
// would also surface `folder` or relation keys.
const SCENE = {
  nodes: Array.from({ length: 10 }, (_, index) => ({
    id: `n${index}`,
    label: `n${index}`,
    type: "code",
    properties: { assembly: index % 2 === 0 ? "core" : "ui" },
  })),
  links: [],
};

const assembly = { kind: "field" as const, field: "assembly" };

/** A key row's name: the first line of the row, above its hint and count. */
const labelOf = (row: HTMLElement) => row.querySelector("span span")?.textContent;

const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "Grouping options" }));
  return screen.getByRole("dialog", { name: "Grouping options" });
};

describe("GroupControl (#151)", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.getState().clear();
    // Radix's slider measures itself.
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

  // Ticket semantra/scene-ux/100: the split pair is 26 and 16px wide and cannot reach 40px each, so a phone
  // takes the one-button form, whose menu starts with the Group switch.
  it("on a phone is one Group button with a 44px hit area and the Group switch in its menu", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE_QUERY,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(<GroupControl />);
    expect(screen.queryByRole("button", { name: "Group on or off" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Grouping options" })).toBeNull();
    const button = screen.getByRole("button", { name: "Group" });
    expect(button.className).toContain("max-sm:before:h-[44px]");
    expect(button.className).toContain("max-sm:before:w-[44px]");
    fireEvent.click(button);
    expect(screen.getByRole("switch", { name: "Group" })).toBeTruthy();
  });

  it("reads plain 'Group' with no Grouping line", () => {
    render(<GroupControl />);
    const toggle = screen.getByRole("button", { name: "Group on or off" });
    expect(toggle.textContent).toContain("Group");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("reads 'Group · <key>' and shows pressed while the current line is on", () => {
    setLiveGrouping({ keys: [assembly] });
    render(<GroupControl />);
    const toggle = screen.getByRole("button", { name: "Group on or off" });
    expect(toggle.textContent).toContain("Group · assembly");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("follows the live Group by only: a kept copy leaves it unpressed and plain", () => {
    seedDrawnGrouping({ keys: [assembly] }, { arrange: false, outline: false });
    render(<GroupControl />);
    const toggle = screen.getByRole("button", { name: "Group on or off" });
    expect(toggle.textContent).not.toContain("assembly");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("region", { name: "Grouping properties" })).toBeNull();

    // A click sets the live Group by on its own, beside the copy.
    fireEvent.click(toggle);
    expect(groupingQueries(useNamedQueryStore.getState().queries).map((query) => query.id)).toContain(LIVE_GROUPING_ID);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  describe("Meaning", () => {
    const notes = (...ids: string[]) => {
      useSceneDataSourceStore.setState({
        attachedSources: new Map(ids.map((id) => [id, { sourceId: id, sourceName: id }])) as never,
      });
      for (const id of ids) markMeaningPending(id);
    };
    const groupedBy = (datasetId: string) =>
      useNamedQueryStore.getState().upsert({
        id: noteGroupsQueryId(datasetId),
        handle: "bymeaning",
        origin: "user",
        enabled: true,
        producer: { kind: "noteGroups", datasetId, count: 6, groups: [] },
      });

    afterEach(() => {
      cancelNoteGroupsRequest();
      for (const id of ["vault", "other"]) clearMeaningPending(id);
      useSceneDataSourceStore.setState({ attachedSources: new Map() });
    });

    it("is no choice where no notes are open", () => {
      render(<GroupControl />);
      expect(within(openMenu()).queryByRole("menuitemradio", { name: /Meaning/ })).toBeNull();
    });

    it("is a choice among the keys, and picked too early says it waits", async () => {
      notes("vault");
      render(<GroupControl />);
      const row = within(openMenu()).getByRole("menuitemradio", { name: /Meaning/ });
      expect(row.getAttribute("aria-checked")).toBe("false");
      expect(screen.queryByRole("group", { name: "Number of groups" })).toBeNull();
      fireEvent.click(row);
      await waitFor(() => expect(row.textContent).toContain("waiting"));

      fireEvent.click(screen.getByRole("menuitemradio", { name: /Assembly/ }));
      expect(isNoteGroupsRequested()).toBe(false);
    });

    it("while on, names the button, is the one ticked, and has a stepper for the number of groups", () => {
      groupedBy("vault");
      notes("vault");
      render(<GroupControl />);
      expect(screen.getByRole("button", { name: "Group on or off" }).textContent).toContain("Group · meaning");
      const dialog = openMenu();
      const ticked = within(dialog).getAllByRole("menuitemradio").filter((row) => row.getAttribute("aria-checked") === "true");
      expect(ticked.map(labelOf)).toEqual(["Meaning"]);
      expect(within(dialog).getByRole("group", { name: "Number of groups" }).textContent).toContain("6");
      expect(within(dialog).getByRole("button", { name: "More groups" })).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Fewer groups" })).toBeTruthy();
    });

    it("names each Dataset when several have notes", () => {
      notes("vault", "other");
      render(<GroupControl />);
      const rows = within(openMenu()).getAllByRole("menuitemradio", { name: /Meaning/ });
      expect(rows.map(labelOf)).toEqual(["Meaning · vault", "Meaning · other"]);
    });
  });

  it("a click flips the current line off, then on again", () => {
    const line = setLiveGrouping({ keys: [assembly] });
    render(<GroupControl />);
    const toggle = screen.getByRole("button", { name: "Group on or off" });

    fireEvent.click(toggle);
    expect(useNamedQueryStore.getState().queries.find((q) => q.id === line.id)!.enabled).toBe(false);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);
    expect(useNamedQueryStore.getState().queries.find((q) => q.id === line.id)!.enabled).not.toBe(
      false
    );
  });

  it("with no live Group by, the menu is a search over the keys, the top ones up front, and a pick sets the live line", () => {
    render(<GroupControl />);
    const dialog = openMenu();
    expect(within(dialog).getByRole("searchbox", { name: "Search the keys" })).toBeTruthy();
    const menu = within(dialog).getByRole("menu", { name: "Group by" });

    // The one readable field, then Communities; the other five keys wait behind Show all.
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map(labelOf)).toEqual(["Assembly", "Communities"]);
    expect(items.every((item) => item.getAttribute("aria-checked") === "false")).toBe(true);
    expect(within(menu).getByRole("menuitem", { name: "Show all (5)" })).toBeTruthy();
    expect(within(menu).queryByRole("menuitemradio", { name: /Components/ })).toBeNull();

    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /Communities/ }));
    const [line] = groupingQueries(useNamedQueryStore.getState().queries);
    expect(line!.id).toBe(LIVE_GROUPING_ID);
    // The line and the toolbar read communities; the stored key is still louvain.
    expect(line!.producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);
    expect(line!.label).toBe("group by communities");
    // The Group menu stays open, now showing the line's key words.
    expect(screen.getByRole("dialog", { name: "Grouping options" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Group by key: communities" })).toBeTruthy();
  });

  it("with no live Group by, a search reaches every key, and Enter starts the live line on the first match", () => {
    render(<GroupControl />);
    const dialog = openMenu();
    const search = within(dialog).getByRole("searchbox", { name: "Search the keys" });
    fireEvent.change(search, { target: { value: "k-c" } });
    const menu = within(dialog).getByRole("menu", { name: "Group by" });
    expect(within(menu).getAllByRole("menuitemradio").map(labelOf)).toEqual(["K-core"]);

    fireEvent.keyDown(search, { key: "Enter" });
    expect(groupingQueries(useNamedQueryStore.getState().queries)[0]!.producer.keys).toEqual([{ kind: "algorithm", algorithm: "k-core" }]);
  });

  describe("with a live Group by, the menu holds its key words (R27)", () => {
    const liveLine = () => useNamedQueryStore.getState().queries.find((query) => query.id === LIVE_GROUPING_ID);
    const openWithLine = (keys: Parameters<typeof setLiveGrouping>[0]["keys"] = [assembly]) => {
      setLiveGrouping({ keys });
      render(<GroupControl />);
      fireEvent.click(screen.getByRole("button", { name: "Grouping options" }));
      return screen.getByRole("dialog", { name: "Grouping options" });
    };

    it("shows Group by, the key's button and + then, in place of the radio list", () => {
      const menu = openWithLine();
      expect(within(menu).queryByRole("menu", { name: "Group by key" })).toBeNull();
      expect(within(menu).queryByRole("menuitemradio")).toBeNull();
      expect(within(menu).getByText("Group by")).toBeTruthy();
      expect(within(menu).getByRole("button", { name: "Group by key: assembly" })).toBeTruthy();
      expect(within(menu).getByRole("button", { name: "Add a key to nest by" })).toBeTruthy();
    });

    it("puts the key words above the Grouping properties", () => {
      const menu = openWithLine();
      const keys = within(menu).getByRole("button", { name: "Group by key: assembly" });
      const properties = within(menu).getByRole("region", { name: "Grouping properties" });
      expect(keys.compareDocumentPosition(properties) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("a key's menu lists the vocabulary with Group counts, and a pick edits the live line", async () => {
      openWithLine();
      fireEvent.click(screen.getByRole("button", { name: "Group by key: assembly" }));
      const keyMenu = await screen.findByRole("menu", { name: "Group by" });
      const communities = within(keyMenu).getByRole("menuitemradio", { name: /Communities/ });
      expect(within(keyMenu).getByRole("menuitemradio", { name: /Assembly/ }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(communities);
      expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(1);
      expect(liveLine()?.producer).toMatchObject({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    });

    it("the Query lines row makes every query line a Group, as one undo step", async () => {
      __resetQueryHistoryForTest();
      openWithLine();
      fireEvent.click(screen.getByRole("button", { name: "Group by key: assembly" }));
      const keyMenu = await screen.findByRole("menu", { name: "Group by" });
      // Not among the top keys: Show all brings it up.
      expect(within(keyMenu).queryByRole("menuitemradio", { name: /Query lines/ })).toBeNull();
      fireEvent.click(within(keyMenu).getByRole("menuitem", { name: /Show all/ }));
      const row = within(keyMenu).getByRole("menuitemradio", { name: /Query lines/ });
      expect(row.textContent).toContain("Each query line is a Group");
      fireEvent.click(row);
      expect(liveLine()?.producer).toMatchObject({ keys: [{ kind: "queries" }] });
      expect(await screen.findByRole("button", { name: "Group by key: queries" })).toBeTruthy();

      expect(await undo()).toBe(true);
      expect(liveLine()?.producer).toMatchObject({ keys: [assembly] });
    });

    it("+ then nests a second key, and its remove button takes it off again", async () => {
      openWithLine();
      fireEvent.click(screen.getByRole("button", { name: "Add a key to nest by" }));
      const keyMenu = await screen.findByRole("menu", { name: "Then by" });
      expect(within(keyMenu).queryByRole("menuitemradio", { name: /Assembly/ })).toBeNull();
      fireEvent.click(within(keyMenu).getByRole("menuitemradio", { name: /Communities/ }));
      expect(liveLine()?.producer).toMatchObject({ keys: [assembly, { kind: "algorithm", algorithm: "louvain" }] });
      fireEvent.click(await screen.findByRole("button", { name: "Remove the key communities" }));
      expect(liveLine()?.producer).toMatchObject({ keys: [assembly] });
    });

    it("the Group menu stays open after a key is picked", async () => {
      openWithLine();
      fireEvent.click(screen.getByRole("button", { name: "Group by key: assembly" }));
      const keyMenu = await screen.findByRole("menu", { name: "Group by" });
      fireEvent.click(within(keyMenu).getByRole("menuitemradio", { name: /Communities/ }));
      expect(screen.getByRole("dialog", { name: "Grouping options" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Group by key: communities" })).toBeTruthy();
    });

    it("Escape in the key menu closes only the key menu, not the Group menu", async () => {
      openWithLine();
      fireEvent.click(screen.getByRole("button", { name: "Group by key: assembly" }));
      const keyMenu = await screen.findByRole("menu", { name: "Group by" });
      fireEvent.keyDown(within(keyMenu).getByRole("menuitemradio", { name: /Communities/ }), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu", { name: "Group by" })).toBeNull());
      expect(screen.getByRole("dialog", { name: "Grouping options" })).toBeTruthy();
    });

    it("keeps Arrange, Outline, Colour nodes and the Territory reach beneath the key words", () => {
      const menu = openWithLine();
      const properties = within(menu).getByRole("region", { name: "Grouping properties" });
      expect(within(properties).getByRole("button", { name: "Arrange" })).toBeTruthy();
      expect(within(properties).getByRole("button", { name: "Outline" })).toBeTruthy();
      expect(within(properties).getByRole("switch", { name: "Colour nodes" })).toBeTruthy();
      expect(within(properties).getByRole("slider", { name: "Territory reach" })).toBeTruthy();
    });
  });

  it("offers no Grouping properties before there is a Grouping line", () => {
    render(<GroupControl />);
    openMenu();
    expect(screen.queryByRole("region", { name: "Grouping properties" })).toBeNull();
  });

  it("offers the line's Arrange, Outline and Colour nodes, through the Groups tab's commands (scene-ux R17)", async () => {
    setLiveGrouping({ keys: [assembly] });
    render(<GroupControl />);
    openMenu();
    const properties = screen.getByRole("region", { name: "Grouping properties" });
    const arrange = within(properties).getByRole("button", { name: "Arrange" });
    expect(arrange.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(arrange);
    await waitFor(() => expect(groupingQueries(useNamedQueryStore.getState().queries)[0]!.producer.arrange).toBe(false));

    // Colour nodes shows while the line outlines, and goes with Outline.
    expect(within(properties).getByRole("switch", { name: "Colour nodes" })).toBeTruthy();
    fireEvent.click(within(properties).getByRole("button", { name: "Outline" }));
    await waitFor(() => expect(within(properties).queryByRole("switch", { name: "Colour nodes" })).toBeNull());
  });

  it("offers the territory reach while the line outlines (moved from the View menu, scene-ux R18)", () => {
    setLiveGrouping({ keys: [assembly] });
    render(<GroupControl />);
    openMenu();
    const properties = screen.getByRole("region", { name: "Grouping properties" });
    const slider = within(properties).getByRole("slider", { name: "Territory reach" });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(DEFAULT_TERRITORY_REACH);
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(selectTerritoryReach(useNamedQueryStore.getState().queries)).toBeGreaterThan(DEFAULT_TERRITORY_REACH);
  });

  // The key menu's own rows (ported from the Groups tab's tests, I1): counts, quiet "not counted yet",
  // and the relations that make no tree behind Show all. The scene has folders and two relations.
  describe("a key's menu rows", () => {
    const FOLDER_SCENE = {
      nodes: [
        { id: "main", label: "main.ts", type: "code", properties: { community: 1, source_file: "src/main.ts" } },
        { id: "a", label: "a.ts", type: "code", properties: { community: 1, source_file: "src/a.ts" } },
        { id: "b", label: "b.ts", type: "code", properties: { community: 1, source_file: "src/b.ts" } },
        { id: "c", label: "c.ts", type: "code", properties: { community: 2, source_file: "src/c.ts" } },
        { id: "d", label: "d.ts", type: "code", properties: { community: 2, source_file: "src/d.ts" } },
        { id: "readme", label: "README.md", type: "document", properties: { community: 2, source_file: "docs/README.md" } },
        { id: "guide", label: "guide.md", type: "document", properties: { community: 2, source_file: "docs/guide.md" } },
        { id: "faq", label: "faq.md", type: "document", properties: { community: 2, source_file: "docs/faq.md" } },
      ],
      links: [
        { id: "main-a", source: "main", target: "a", type: "contains" },
        { id: "readme-guide", source: "readme", target: "guide", type: "references" },
      ],
    };

    const openKeyMenu = async () => {
      const brain = createGraphologyBrain();
      await brain.ingest(FOLDER_SCENE);
      useGraphStore.setState({ brain });
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      render(<GroupControl />);
      fireEvent.click(screen.getByRole("button", { name: "Grouping options" }));
      fireEvent.click(await screen.findByRole("button", { name: "Group by key: folder" }));
      return screen.findByRole("menu", { name: "Group by" });
    };

    const showAll = (menu: HTMLElement) => fireEvent.click(within(menu).getByRole("menuitem", { name: /Show all/ }));

    it("shows Folder, Kind, the readable field and Communities up front, and counts the rest behind Show all", async () => {
      const menu = await openKeyMenu();
      const labels = () => within(menu).getAllByRole("menuitemradio").map(labelOf);
      expect(labels()).toEqual(["Folder", "Kind", "Community", "Communities"]);
      expect(within(menu).getByRole("menuitem", { name: "Show all (7)" })).toBeTruthy();
      showAll(menu);
      expect(labels()).toEqual([
        "Folder",
        "Kind",
        "Community",
        "Communities",
        "Components",
        "K-core",
        "Number of links in 4 bands",
        "Role",
        "Contains",
        "References",
        "Query lines",
      ]);
      expect(within(menu).getByRole("menuitem", { name: "Show fewer" })).toBeTruthy();
    });

    it("counts components and k-core, and says quietly that Communities is not counted until Louvain has run (#126)", async () => {
      const menu = await openKeyMenu();
      const communities = within(menu).getByRole("menuitemradio", { name: /Communities/ });
      expect(communities.textContent).toContain(NOT_COUNTED_YET);
      expect(communities.textContent).not.toContain("…");
      expect(communities.textContent).not.toMatch(/\d+ groups?/);
      // Linear in the links, so the menu asks for them (with no Worker here, they run at once).
      // Two linked pairs, each under the size floor, share "other"; the four linked nodes are core 1.
      showAll(menu);
      expect(within(menu).getByRole("menuitemradio", { name: /Components/ }).textContent).toMatch(/1 group(?!s)/);
      expect(within(menu).getByRole("menuitemradio", { name: /K-core/ }).textContent).toMatch(/1 group(?!s)/);
    });

    it("keeps relations that make no tree behind Show all, and a search reaches them too", async () => {
      const menu = await openKeyMenu();
      expect(within(menu).queryByRole("menuitemradio", { name: /Contains/ })).toBeNull();
      expect(within(menu).queryByRole("menuitemradio", { name: /References/ })).toBeNull();
      showAll(menu);
      expect(within(menu).getByRole("menuitemradio", { name: /Contains/ })).toBeTruthy();
      expect(within(menu).getByRole("menuitemradio", { name: /References/ }).textContent).toMatch(/along its 1 references link(?!s)/);
    });
  });

  // spec §2, R27: below splitGroup (18 rem) one button opens the Group menu, whose first row switches Group.
  describe("under 18 rem, one button (splitGroup off)", () => {
    const renderThin = () =>
      render(
        <SceneFitProvider value={fitForWidth(17.25)}>
          <GroupControl />
        </SceneFitProvider>,
      );
    const openThin = () => {
      fireEvent.click(screen.getByRole("button", { name: "Group" }));
      return screen.getByRole("dialog", { name: "Grouping options" });
    };

    it("is one button named Group, with no chevron, that opens the menu", () => {
      renderThin();
      expect(screen.queryByRole("button", { name: "Group on or off" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Grouping options" })).toBeNull();
      const button = screen.getByRole("button", { name: "Group" });
      expect(button.getAttribute("aria-haspopup")).toBe("dialog");
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(openThin()).toBeTruthy();
      expect(button.getAttribute("aria-expanded")).toBe("true");
    });

    it("starts the menu with a Group switch, which turns the live Group by on and off", () => {
      renderThin();
      const menu = openThin();
      const first = menu.querySelector("button, [role=switch], [role=menuitemradio]");
      const toggle = within(menu).getByRole("switch", { name: "Group" });
      expect(first).toBe(toggle);
      expect(toggle.getAttribute("aria-checked")).toBe("false");

      fireEvent.click(toggle);
      const [line] = groupingQueries(useNamedQueryStore.getState().queries);
      expect(line).toBeDefined();
      expect(line!.id).toBe(LIVE_GROUPING_ID);
      expect(line!.enabled).not.toBe(false);
      expect(within(menu).getByRole("switch", { name: "Group" }).getAttribute("aria-checked")).toBe("true");

      fireEvent.click(within(menu).getByRole("switch", { name: "Group" }));
      expect(groupingQueries(useNamedQueryStore.getState().queries)[0]!.enabled).toBe(false);
    });

    it("shows the button pressed while the live Group by is on, and keeps the key words in the menu", () => {
      setLiveGrouping({ keys: [assembly] });
      renderThin();
      expect(screen.getByRole("button", { name: "Group" }).getAttribute("aria-pressed")).toBe("true");
      const menu = openThin();
      expect(within(menu).getByRole("switch", { name: "Group" }).getAttribute("aria-checked")).toBe("true");
      expect(within(menu).getByRole("button", { name: "Group by key: assembly" })).toBeTruthy();
    });

    it("keeps the split form from 18 rem: the toggle and its chevron", () => {
      render(
        <SceneFitProvider value={fitForWidth(18)}>
          <GroupControl />
        </SceneFitProvider>,
      );
      expect(screen.getByRole("button", { name: "Group on or off" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Grouping options" })).toBeTruthy();
      cleanup();
      render(
        <SceneFitProvider value={fitForWidth(18)}>
          <GroupControl />
        </SceneFitProvider>,
      );
      expect(within(openMenu()).queryByRole("switch", { name: "Group" })).toBeNull();
    });
  });
});
