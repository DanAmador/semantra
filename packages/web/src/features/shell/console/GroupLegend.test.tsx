// @vitest-environment jsdom
// A Group's swatch in the Legend opens a colour picker (grouping colours, task 1). The swatch is a
// button for the Groups that take a colour (the published families); picking runs `setGroupColor`
// on the Legend's line through `runQueryCommand`, the command the row menu runs. Nested Groups
// keep a plain swatch: they take a shade of their family.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock("sonner", async (importOriginal) => ({ ...(await importOriginal<typeof import("sonner")>()), toast }));

import { publishGroupColors, useGroupColorStore } from "./groupColors";
import { GroupsFilter, useShownGroupingLine } from "./GroupsFilter";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { isGroupHidden } from "@/entities/query/command/groupEffects";
import { setLiveGrouping, groupingQueries } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { __resetQueryHistoryForTest, undo, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { DEFAULT_SCENE_LOOK } from "@/features/scene/graph/style/sceneLook";
import { TERRITORY_PALETTE } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const SCENE = {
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
  links: [{ id: "main-a", source: "main", target: "a", type: "contains" }],
};

const GroupsTab = () => {
  const line = useShownGroupingLine();
  return line ? <GroupsFilter line={line} /> : <p>No Groups tab</p>;
};

const groupColorsOf = (lineId: string) =>
  groupingQueries(useNamedQueryStore.getState().queries).find((query) => query.id === lineId)!.producer.groupColors;

/** A folder Grouping with both its Groups published as families, as the territories layer would. */
const setUp = async () => {
  const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
  render(<GroupsTab />);
  const list = await screen.findByRole("list", { name: "Groups" });
  await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
  const ids = within(list)
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("data-group-id")!);
  act(() =>
    publishGroupColors(
      line.id,
      new Map([
        [ids[0]!, "#89a7cd"],
        [ids[1]!, "#cdc699"],
      ]),
      [
        { groupId: ids[0]!, name: "src", count: 5 },
        { groupId: ids[1]!, name: "docs", count: 3 },
      ]
    )
  );
  return { line, list, srcId: ids[0]!, docsId: ids[1]! };
};

describe("the Legend's colour picker", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useGroupColorStore.setState({ published: null });
  });

  afterEach(() => cleanup());

  it("a family swatch is a button that opens the picker", async () => {
    const { list } = await setUp();
    expect(screen.queryByRole("dialog", { name: "Colour of docs" })).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Colour of docs" }));
    const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
    // The category palette's colours are there to click.
    for (const hex of TERRITORY_PALETTE) expect(within(picker).getByRole("button", { name: hex })).toBeTruthy();
  });

  it("picking a palette colour sets the Group's colour on the line", async () => {
    const { line, list, docsId } = await setUp();
    fireEvent.click(within(list).getByRole("button", { name: "Colour of docs" }));
    const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
    fireEvent.click(within(picker).getByRole("button", { name: TERRITORY_PALETTE[2] }));
    expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[2] });
  });

  it("a swatch shows the pick at once, over the published colour", async () => {
    const { list } = await setUp();
    const swatch = () => within(list).getByRole("button", { name: "Colour of docs" });
    expect(swatch().style.backgroundColor).toBe("rgb(205, 198, 153)");
    fireEvent.click(swatch());
    const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
    fireEvent.click(within(picker).getByRole("button", { name: TERRITORY_PALETTE[2] }));
    expect(swatch().style.backgroundColor).toBe("rgb(201, 148, 159)");
  });

  it("a typed hex colour sets the Group's colour", async () => {
    const { line, list, srcId } = await setUp();
    fireEvent.click(within(list).getByRole("button", { name: "Colour of src" }));
    const picker = await screen.findByRole("dialog", { name: "Colour of src" });
    fireEvent.change(within(picker).getByRole("textbox", { name: "Hex colour of src" }), { target: { value: "#aa3366" } });
    await waitFor(() => expect(groupColorsOf(line.id)).toEqual({ [srcId]: "#aa3366" }));
  });

  it("Back to default shows only when the Group has a colour, and clears it", async () => {
    const { line, list, docsId } = await setUp();
    fireEvent.click(within(list).getByRole("button", { name: "Colour of docs" }));
    const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
    expect(within(picker).queryByRole("button", { name: "Back to default" })).toBeNull();

    fireEvent.click(within(picker).getByRole("button", { name: TERRITORY_PALETTE[4] }));
    expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[4] });

    fireEvent.click(await within(picker).findByRole("button", { name: "Back to default" }));
    expect(groupColorsOf(line.id)).toBeUndefined();
    expect(within(picker).queryByRole("button", { name: "Back to default" })).toBeNull();
  });

  it("a nested Group has a plain swatch that says it takes a shade of its parent", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(2));
    const rows = within(list).getAllByRole("listitem");
    const family = rows.find((row) => row.getAttribute("data-depth") === "0")!;
    const nested = rows.find((row) => row.getAttribute("data-depth") === "1")!;
    act(() =>
      publishGroupColors(line.id, new Map([[family.getAttribute("data-group-id")!, "#89a7cd"]]), [
        { groupId: family.getAttribute("data-group-id")!, name: family.getAttribute("data-group-name")!, count: 5 },
      ])
    );
    expect(within(nested).queryByRole("button", { name: /^Colour of/ })).toBeNull();
    expect(nested.querySelector("[data-swatch]")!.getAttribute("title")).toMatch(/shade of its parent Group/);
    expect(within(family).getByRole("button", { name: /^Colour of/ })).toBeTruthy();
  });

  it("swatches are not buttons while the line's colours are not published", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(within(list).queryByRole("button", { name: /^Colour of/ })).toBeNull();
  });

  it("is focusable, opens from the keyboard, and Escape closes it and returns focus to the swatch", async () => {
    const { list } = await setUp();
    const swatch = within(list).getByRole("button", { name: "Colour of docs" });
    // The swatch takes focus like any button, and Enter or Space on a button is a click.
    swatch.focus();
    expect(document.activeElement).toBe(swatch);
    fireEvent.click(swatch);
    const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
    fireEvent.keyDown(within(picker).getAllByRole("button")[0]!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Colour of docs" })).toBeNull());
    expect(document.activeElement).toBe(within(list).getByRole("button", { name: "Colour of docs" }));
  });

  it("one palette pick is one undo step: undo brings back the colour before it", async () => {
    __resetQueryHistoryForTest();
    const { line, list, docsId } = await setUp();
    const pickFromPalette = async (hex: string) => {
      fireEvent.click(within(list).getByRole("button", { name: "Colour of docs" }));
      const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
      fireEvent.click(within(picker).getByRole("button", { name: hex }));
      fireEvent.keyDown(within(picker).getAllByRole("button")[0]!, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Colour of docs" })).toBeNull());
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    };
    await pickFromPalette(TERRITORY_PALETTE[1]!);
    await pickFromPalette(TERRITORY_PALETTE[2]!);
    expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[2] });

    await undo();
    expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[1] });
    await undo();
    expect(groupColorsOf(line.id)).toBeUndefined();
  });

  describe("in the phone layout", () => {
    const realMatchMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query === PHONE_QUERY,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;
    });
    afterEach(() => {
      window.matchMedia = realMatchMedia;
    });

    it("rows are 44px tall, the swatch's hit area fills the row, and the picker opens and picks", async () => {
      const { line, list, docsId } = await setUp();
      const swatch = within(list).getByRole("button", { name: "Colour of docs" });
      expect(swatch.hasAttribute("data-tall-target")).toBe(true);
      expect(swatch.className).toContain("after:-inset-y-[17px]");
      expect(swatch.closest("li")!.className).toContain("min-h-[44px]");

      fireEvent.click(swatch);
      const picker = await screen.findByRole("dialog", { name: "Colour of docs" });
      fireEvent.click(within(picker).getByRole("button", { name: TERRITORY_PALETTE[3] }));
      expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[3] });
    });
  });
});

// scene-chrome R17: a row above the Groups list shows and hides every top-level Group, each in one
// write (one undo step).
describe("Show all and Hide all", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useGroupColorStore.setState({ published: null });
    __resetQueryHistoryForTest();
  });

  afterEach(() => cleanup());

  const steps = () => useQueryHistoryStore.getState().past.length;
  const hides = () => useNamedQueryStore.getState().queries.filter((query) => query.action === "hide");

  const open = async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    return list;
  };

  it("says All shown with a Hide all button while nothing is hidden", async () => {
    await open();
    expect(screen.getByText("All shown")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide all" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("Hide all hides every Group in one step, and Show all brings them back in one step", async () => {
    const list = await open();
    const before = steps();

    fireEvent.click(screen.getByRole("button", { name: "Hide all" }));
    await waitFor(() => expect(screen.getByText("0 of 2 shown")).toBeTruthy());
    expect(steps()).toBe(before + 1);
    expect(hides()).toHaveLength(2);
    expect(within(list).getByRole("button", { name: "Show src" })).toBeTruthy();
    expect(within(list).getByRole("button", { name: "Show docs" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show all" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hide all" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(screen.getByText("All shown")).toBeTruthy());
    expect(steps()).toBe(before + 2);
    expect(hides()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Hide all" })).toBeTruthy();
  });

  it("counts the Groups shown when only some are hidden, and Show all stays offered", async () => {
    const list = await open();
    fireEvent.click(within(list).getByRole("button", { name: "Hide docs" }));
    expect(screen.getByText("1 of 2 shown")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show all" })).toBeTruthy();
  });

  it("Show all also clears a nested Group hidden on its own, and the label reads All shown (R17)", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").some((row) => row.getAttribute("data-depth") === "1")).toBe(true));
    const nested = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-depth") === "1")!;
    fireEvent.click(within(nested).getByRole("button", { name: `Hide ${nested.getAttribute("data-group-name")}` }));
    expect(hides()).toHaveLength(1);
    // One listed Group is hidden on its own, so not everything is shown.
    expect(screen.queryByText("All shown")).toBeNull();
    await waitFor(() => expect(steps()).toBeGreaterThan(0));
    const before = steps();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(screen.getByText("All shown")).toBeTruthy());
    expect(hides()).toHaveLength(0);
    await waitFor(() => expect(steps()).toBe(before + 1));
    expect(screen.getByRole("button", { name: "Hide all" })).toBeTruthy();
  });

  it("Hide all hides only the top-level Groups, and the Groups under them read hidden too", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").some((row) => row.getAttribute("data-depth") === "1")).toBe(true));
    const topLevelCount = within(list).getAllByRole("listitem").filter((row) => row.getAttribute("data-depth") === "0").length;
    const nested = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-depth") === "1")!;
    fireEvent.click(within(nested).getByRole("button", { name: `Hide ${nested.getAttribute("data-group-name")}` }));
    await waitFor(() => expect(steps()).toBeGreaterThan(0));
    const before = steps();

    // Hide all is offered once nothing is hidden: clear the nested hide first (Show all), then Hide all.
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(screen.getByText("All shown")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Hide all" }));
    await waitFor(() => expect(hides()).toHaveLength(topLevelCount));
    await waitFor(() => expect(steps()).toBe(before + 2));
    // A Group under a hidden one is hidden too.
    expect(screen.getByText(/^0 of \d+ shown$/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(screen.getByText("All shown")).toBeTruthy());
    await waitFor(() => expect(steps()).toBe(before + 3));
    expect(hides()).toHaveLength(0);
  });

  it("one undo takes back a Hide all", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Hide all" }));
    await waitFor(() => expect(hides()).toHaveLength(2));
    expect(await undo()).toBe(true);
    expect(hides()).toHaveLength(0);
  });
});

// scene-chrome R18, CR3: a Group row's menu holds what the territory's Group menu and Visual
// Style did, and the territory-only hide nothing else sets.
describe("a Group row's menu", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useGroupColorStore.setState({ published: null });
    useGraphVisualStyleStore.getState().hydrate(null, { look: undefined });
    __resetQueryHistoryForTest();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const queries = () => useNamedQueryStore.getState().queries;
  const hiddenTerritories = (lineId: string) =>
    groupingQueries(queries()).find((query) => query.id === lineId)!.producer.hiddenTerritories;
  const rowOf = (list: HTMLElement, name: string) =>
    within(list)
      .getAllByRole("listitem")
      .find((row) => row.getAttribute("data-group-name") === name)!;
  const rightClick = (row: HTMLElement) =>
    act(() => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
  const openMenu = (list: HTMLElement, name: string) => {
    rightClick(rowOf(list, name));
    return screen.getByRole("dialog", { name: `${name} options` });
  };

  it("lists Hide, Show only, territory, Highlight, Frame, Colour; Reset only once it has a colour", async () => {
    const { list } = await setUp();
    const menu = openMenu(list, "docs");
    expect(within(menu).getByText("docs")).toBeTruthy();
    expect(within(menu).getByText("3")).toBeTruthy();
    for (const name of ["Hide its nodes", "Show only this Group", "Hide its territory", "Highlight its nodes", "Frame it"]) {
      expect(within(menu).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(menu).getByText("Colour")).toBeTruthy();
    expect(within(menu).queryByRole("button", { name: "Reset its colour" })).toBeNull();
  });

  it("gives the ⋯ its coarse-pointer size in the row's last grid track, so it neither clips nor scrolls", async () => {
    const { list } = await setUp();
    const row = rowOf(list, "docs");
    expect(row.className).toContain("grid-cols-[14px_10px_minmax(0,1fr)_auto_26px_22px]");
    expect(row.className).toContain("[@media(pointer:coarse)]:grid-cols-[14px_10px_minmax(0,1fr)_auto_26px_36px]");
    expect(within(row).getByRole("button", { name: "docs options" }).className).toContain("[@media(pointer:coarse)]:w-9");
  });

  it("opens from the row's ⋯ button too", async () => {
    const { list } = await setUp();
    fireEvent.click(within(list).getByRole("button", { name: "docs options" }));
    expect(screen.getByRole("dialog", { name: "docs options" })).toBeTruthy();
  });

  it("Hide its nodes hides the Group's members, and then offers Show its nodes", async () => {
    const { line, list, docsId } = await setUp();
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Hide its nodes" }));
    await waitFor(() => expect(isGroupHidden(queries(), line.id, docsId)).toBe(true));
    expect(within(openMenu(list, "docs")).getByRole("button", { name: "Show its nodes" })).toBeTruthy();
  });

  it("Show only this Group shows it and hides every other top-level Group, in one write", async () => {
    const { line, list, srcId, docsId } = await setUp();
    const before = useQueryHistoryStore.getState().past.length;
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Show only this Group" }));
    await waitFor(() => expect(isGroupHidden(queries(), line.id, srcId)).toBe(true));
    expect(isGroupHidden(queries(), line.id, docsId)).toBe(false);
    expect(useQueryHistoryStore.getState().past.length).toBe(before + 1);
  });

  it("Show only this Group also shows a hidden Group it is picked on", async () => {
    const { line, list, srcId, docsId } = await setUp();
    fireEvent.click(within(list).getByRole("button", { name: "Hide docs" }));
    await waitFor(() => expect(isGroupHidden(queries(), line.id, docsId)).toBe(true));
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Show only this Group" }));
    await waitFor(() => expect(isGroupHidden(queries(), line.id, docsId)).toBe(false));
    expect(isGroupHidden(queries(), line.id, srcId)).toBe(true);
  });

  it("Hide its territory records it on the live line, strikes the row, and Show its territory undoes it", async () => {
    const { line, list, docsId } = await setUp();
    expect(rowOf(list, "docs").getAttribute("data-territory-hidden")).toBeNull();
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Hide its territory" }));
    await waitFor(() => expect(hiddenTerritories(line.id)).toEqual([docsId]));
    const row = rowOf(list, "docs");
    expect(row.getAttribute("data-territory-hidden")).toBe("");
    // The name and swatch show it (F27c); the Group's nodes are not hidden.
    expect(within(row).getByText("docs").className).toContain("line-through");
    expect(within(row).getByRole("button", { name: "Colour of docs" }).className).toContain("opacity-30");
    expect(isGroupHidden(queries(), line.id, docsId)).toBe(false);
    expect(within(row).getByRole("button", { name: "Hide docs" })).toBeTruthy();

    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Show its territory" }));
    await waitFor(() => expect(hiddenTerritories(line.id)).toBeUndefined());
    expect(rowOf(list, "docs").getAttribute("data-territory-hidden")).toBeNull();
  });

  it("Highlight its nodes makes the Group's highlight query", async () => {
    const { list } = await setUp();
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Highlight its nodes" }));
    await waitFor(() => expect(queries().some((query) => query.action === "highlight")).toBe(true));
  });

  it("Frame it points the camera at the Group's members, and selects nothing", async () => {
    const { list } = await setUp();
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Frame it" }));
    expect(dispatch).toHaveBeenCalledTimes(1);
    const intent = dispatch.mock.calls[0]![1];
    expect(intent).toMatchObject({ type: "cameraFocus", target: { type: "nodes" } });
    const ids = (intent as { target: { ids: string[] } }).target.ids;
    expect([...ids].sort()).toEqual(["faq", "guide", "readme"]);
  });

  it("Colour sets the Group's colour on the line, and Reset its colour gives the palette's back", async () => {
    const { line, list, docsId } = await setUp();
    fireEvent.click(within(within(openMenu(list, "docs")).getByRole("group", { name: "Colour" })).getByRole("button", { name: TERRITORY_PALETTE[3] }));
    expect(groupColorsOf(line.id)).toEqual({ [docsId]: TERRITORY_PALETTE[3] });

    fireEvent.click(within(openMenu(list, "docs")).getByRole("button", { name: "Reset its colour" }));
    expect(groupColorsOf(line.id)).toBeUndefined();
    expect(within(openMenu(list, "docs")).queryByRole("button", { name: "Reset its colour" })).toBeNull();
  });

  it("Custom colour takes a typed hex, kept on the line once typing pauses", async () => {
    const { line, list, docsId } = await setUp();
    fireEvent.click(within(openMenu(list, "docs")).getByText("Custom colour"));
    fireEvent.change(screen.getByRole("textbox", { name: "Hex colour of docs" }), { target: { value: "#aa3366" } });
    await waitFor(() => expect(groupColorsOf(line.id)).toEqual({ [docsId]: "#aa3366" }));
  });

  it("a nested Group's menu says it takes a shade of its parent, and offers no Show only", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(2));
    const family = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-depth") === "0")!;
    act(() =>
      publishGroupColors(line.id, new Map([[family.getAttribute("data-group-id")!, "#89a7cd"]]), [
        { groupId: family.getAttribute("data-group-id")!, name: family.getAttribute("data-group-name")!, count: 5 },
      ])
    );
    const nested = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-depth") === "1")!;
    rightClick(nested);
    const menu = screen.getByRole("dialog", { name: `${nested.getAttribute("data-group-name")} options` });
    expect(within(menu).queryByRole("button", { name: "Show only this Group" })).toBeNull();
    expect(within(menu).queryByRole("group", { name: "Colour" })).toBeNull();
    expect(within(menu).getByText("Takes a shade of its parent Group.")).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "Hide its nodes" })).toBeTruthy();
  });
});

describe("the Groups tab's header menu (R19)", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useGroupColorStore.setState({ published: null });
    useGraphVisualStyleStore.getState().hydrate(null, { look: undefined });
  });
  afterEach(() => cleanup());

  it("sets the Territory opacity and resets it", async () => {
    await setUp();
    fireEvent.click(screen.getByRole("button", { name: "Groups options" }));
    const menu = screen.getByRole("dialog", { name: "Groups options" });
    fireEvent.keyDown(within(menu).getByRole("slider", { name: "Territory opacity" }), { key: "ArrowRight" });
    expect(useGraphVisualStyleStore.getState().look.territory.opacity).toBeCloseTo(1.05, 5);
    fireEvent.click(within(menu).getByRole("button", { name: "Reset" }));
    expect(useGraphVisualStyleStore.getState().look.territory).toEqual(DEFAULT_SCENE_LOOK.territory);
  });

  it("Reset puts back the territory opacity only", async () => {
    useGraphVisualStyleStore.getState().setLook("node", { size: 2 });
    await setUp();
    fireEvent.click(screen.getByRole("button", { name: "Groups options" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Groups options" })).getByRole("button", { name: "Reset" }));
    expect(useGraphVisualStyleStore.getState().look.node.size).toBe(2);
  });

  it("opens on a right-click of the Show all row", async () => {
    await setUp();
    act(() => {
      screen.getByText("All shown").closest("[data-row-menu]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(screen.getByRole("dialog", { name: "Groups options" })).toBeTruthy();
  });
});

// Ticket semantra/quiet-scene/136 (reverses supernodes/046): a click on a row's name selects its
// Group and frames it; the second click of a double click collapses it. Shift, Ctrl or ⌘ only selects.
describe("a row's name selects its Group, and a double click collapses it", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useGroupColorStore.setState({ published: null });
    __resetQueryHistoryForTest();
  });
  afterEach(() => cleanup());

  const foldOf = () => groupingQueries(useNamedQueryStore.getState().queries)[0]?.producer.fold;
  const open = async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    return list;
  };
  const docsRow = (list: HTMLElement) =>
    within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-group-name") === "docs")!;
  /** A double click as the browser sends it: two clicks, the second with `detail` 2. */
  const doubleClick = (element: HTMLElement, init: MouseEventInit = {}) => {
    fireEvent.click(element, { ...init, detail: 1 });
    fireEvent.click(element, { ...init, detail: 2 });
  };

  it("one click selects the Group's members and frames them, and folds nothing", async () => {
    const list = await open();
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    fireEvent.click(within(docsRow(list)).getByText("docs"), { detail: 1 });
    expect(foldOf()).toBeUndefined();
    expect([...getActiveSelectedIds()].sort()).toEqual(["faq", "guide", "readme"]);
    expect(dispatch.mock.calls.at(-1)![1]).toMatchObject({
      type: "cameraFocus",
      target: { type: "nodes", ids: expect.arrayContaining(["faq", "guide", "readme"]) },
    });
    dispatch.mockRestore();
  });

  it("a double click collapses the Group by itself in one write, frames its hub, and the undo says Collapse", async () => {
    const list = await open();
    const docs = docsRow(list);
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    doubleClick(within(docs).getByText("docs"));
    expect(foldOf()).toEqual({ layer: 0, shut: [docs.getAttribute("data-group-id")] });
    expect(dispatch.mock.calls.at(-1)![1]).toMatchObject({ type: "cameraFocus", target: { type: "node" } });
    dispatch.mockRestore();
    await waitFor(() => expect(useQueryHistoryStore.getState().past.length).toBeGreaterThan(0));
    await undo();
    expect(foldOf()).toBeUndefined();
    expect(toast.mock.calls.at(-1)![0]).toBe("Undid: collapse docs");
  });

  it("a double click on a collapsed Group expands it", async () => {
    const list = await open();
    doubleClick(within(docsRow(list)).getByText("docs"));
    expect(foldOf()).toBeTruthy();
    await waitFor(() => expect(within(docsRow(list)).getByText("docs")).toBeTruthy());
    doubleClick(within(docsRow(list)).getByText("docs"));
    expect(foldOf()).toBeUndefined();
  });

  it("the armed Select tool folds nothing either, as SelectionHandler reads it as a modifier", async () => {
    const list = await open();
    const docs = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-group-name") === "docs")!;
    useSelectionToolStore.getState().setTool("select");
    try {
      doubleClick(within(docs).getByText("docs"));
      expect(foldOf()).toBeUndefined();
    } finally {
      useSelectionToolStore.getState().setTool("none");
    }
  });

  it("Shift, Ctrl or ⌘ folds nothing, even twice", async () => {
    const list = await open();
    const docs = within(list).getAllByRole("listitem").find((row) => row.getAttribute("data-group-name") === "docs")!;
    doubleClick(within(docs).getByText("docs"), { shiftKey: true });
    doubleClick(within(docs).getByText("docs"), { metaKey: true });
    expect(foldOf()).toBeUndefined();
  });
});
