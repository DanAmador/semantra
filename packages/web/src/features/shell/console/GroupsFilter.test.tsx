// @vitest-environment jsdom
// #129: the Filters card's Groups tab (the legend, which the query bar held before #129's move). Its header holds the
// Group count and changes nothing about the Grouping (the key words and switches are the Group
// menu's, scene-chrome R15); its rows (swatch, name, count) are sorted by size with nested Groups under their parent. Hover points the territories
// layer at the Group, a click frames its members, and the eye hides its members, every Group
// alike: a hide on a frozen copy of the live Group by (scene-chrome R16).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publishGroupColors, useGroupColorStore } from "./groupColors";
import { GroupLegend } from "./GroupLegend";
import { useGroupPointerStore } from "./groupPointer";
import { GroupsFilter, useShownGroupingLine } from "./GroupsFilter";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { groupHideQueryId, setGroupMembersEffect } from "@/entities/query/command/groupEffects";
import { setLiveGrouping, groupingQueries, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { __resetQueryHistoryForTest } from "@/features/interaction/state/queryHistoryStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";


installCommandPaletteDom();

// Two folders: src (4 files, two communities) and docs (3 files, one community).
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
  links: [
    { id: "main-a", source: "main", target: "a", type: "contains" },
    { id: "readme-guide", source: "readme", target: "guide", type: "references" },
  ],
};

const copyOf = () => groupingQueries(useNamedQueryStore.getState().queries).find((line) => line.id !== LIVE_GROUPING_ID)!;

/** The Groups tab as the Filters card draws it, for the Grouping that is on. */
const GroupsTab = () => {
  const line = useShownGroupingLine();
  return line ? <GroupsFilter line={line} /> : <p>No Groups tab</p>;
};

const openLegend = async () => {
  render(<GroupsTab />);
  return screen.findByRole("list", { name: "Groups" });
};

const rowNames = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("data-group-name"));

describe("the legend rows (#129)", () => {
  let dispatch: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    useCommandPaletteStore.getState().close();
    useGroupPointerStore.setState({ pointed: null });
    useGroupColorStore.setState({ published: null });
    dispatch = vi.fn();
    useInteractionHubStore.setState({ dispatch } as never);
  });

  afterEach(() => cleanup());

  it("lists every Group with its count, largest first", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));
    const src = within(list).getAllByRole("listitem")[0]!;
    expect(within(src).getByText("5")).toBeTruthy();
  });

  it("indents nested Groups under their parent", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toContain("src"));
    // src holds most of the nodes (5 of 8), so it starts open, like a trunk on the map.
    const rows = within(list).getAllByRole("listitem");
    const src = rows.findIndex((row) => row.getAttribute("data-group-name") === "src");
    const child = rows[src + 1]!;
    expect(child.getAttribute("data-depth")).toBe("1");
    expect(Number(within(child).getByTestId("legend-count").textContent)).toBeLessThanOrEqual(5);

    fireEvent.click(within(list).getByRole("button", { name: "Hide the Groups in src" }));
    expect(within(list).getAllByRole("listitem").every((row) => row.getAttribute("data-depth") === "0")).toBe(true);
    fireEvent.click(within(list).getByRole("button", { name: "Show the Groups in src" }));
    expect(within(list).getAllByRole("listitem").some((row) => row.getAttribute("data-depth") === "1")).toBe(true);
  });

  it("pointing at a row points the territories layer at its Group", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));
    const docs = within(list).getAllByRole("listitem")[1]!;
    fireEvent.pointerEnter(docs);
    expect(useGroupPointerStore.getState().pointed).toMatchObject({ groupingQueryId: line.id, groupId: expect.stringContaining("docs") });
    fireEvent.pointerLeave(docs);
    expect(useGroupPointerStore.getState().pointed).toBeNull();
  });

  it("a click frames the Group's members (136), Shift too, and a double click frames the hub it collapses into", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));
    fireEvent.click(within(list).getByRole("button", { name: "docs" }), { shiftKey: true });
    expect(dispatch).toHaveBeenCalledTimes(1);
    const [, intent] = dispatch.mock.calls[0]!;
    expect(intent).toMatchObject({ type: "cameraFocus", target: { type: "nodes" } });
    expect([...intent.target.ids].sort()).toEqual(["faq", "guide", "readme"]);
    fireEvent.click(within(list).getByRole("button", { name: "docs" }), { detail: 1 });
    const [, plain] = dispatch.mock.calls[1]!;
    expect(plain).toMatchObject({ type: "cameraFocus", target: { type: "nodes" } });
    expect([...plain.target.ids].sort()).toEqual(["faq", "guide", "readme"]);
    fireEvent.click(within(list).getByRole("button", { name: "docs" }), { detail: 2 });
    const [, hubbed] = dispatch.mock.calls[2]!;
    expect(hubbed).toMatchObject({ type: "cameraFocus", target: { type: "node" } });
    expect(["faq", "guide", "readme"]).toContain(hubbed.target.id);
  });

  it("the eye on a structural Group hides its members through a hide on a frozen copy, and shows them again", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));
    const docsId = within(list).getAllByRole("listitem")[1]!.getAttribute("data-group-id")!;

    fireEvent.click(within(list).getByRole("button", { name: "Hide docs" }));
    const copy = copyOf();
    const hide = useNamedQueryStore.getState().queries.find((query) => query.id === groupHideQueryId(copy.id, docsId));
    expect(hide).toMatchObject({ action: "hide", producer: { source: { kind: "inGroup", grouping: copy.id, group: docsId } } });
    expect(within(list).getByRole("button", { name: "Show docs" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(list).getByRole("button", { name: "Show docs" }));
    expect(useNamedQueryStore.getState().queries.some((query) => query.id === groupHideQueryId(copy.id, docsId))).toBe(false);
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(1);
  });

  it("provides Show all and Hide all for the Groups", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));

    expect(screen.getByText("All shown")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide all" }));

    await waitFor(() => expect(screen.getByText("0 of 2 shown")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));

    await waitFor(() => expect(screen.getByText("All shown")).toBeTruthy());
  });

  it("the eye on a category Group hides its members too, on a frozen copy, labelled by the Group's name", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const list = await openLegend();
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0));
    const first = within(list).getAllByRole("listitem")[0]!;
    const name = first.getAttribute("data-group-name")!;
    const groupId = first.getAttribute("data-group-id")!;

    fireEvent.click(within(first).getByRole("button", { name: `Hide ${name}` }));
    const copy = copyOf();
    expect(copy.producer).toMatchObject({ arrange: false, outline: false });
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === groupHideQueryId(copy.id, groupId))).toMatchObject({
      action: "hide",
      parentId: copy.id,
      producer: { source: { kind: "inGroup", grouping: copy.id, group: groupId } },
    });
    // The territory is not what the eye records any more.
    expect(groupingQueries(useNamedQueryStore.getState().queries).find((q) => q.id === line.id)!.producer.hiddenTerritories).toBeUndefined();
    const shown = within(list).getByRole("button", { name: `Show ${name}` });
    expect(shown.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(shown);
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "hide")).toBe(false);
  });

  it("wears the territory colours the territories layer publishes, grey until then", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const list = await openLegend();
    await waitFor(() => expect(rowNames(list)).toEqual(["src", "docs"]));
    const swatch = (index: number) => within(list).getAllByRole("listitem")[index]!.querySelector("[data-swatch]") as HTMLElement;
    expect(swatch(1).style.backgroundColor).toBe("");

    const docsId = within(list).getAllByRole("listitem")[1]!.getAttribute("data-group-id")!;
    act(() => publishGroupColors(line.id, new Map([[docsId, "#89a7cd"]])));
    expect(swatch(1).style.backgroundColor).toBe("rgb(137, 167, 205)");
    // Colours published for another Grouping line are not this legend's.
    act(() => publishGroupColors("grouping:other", new Map([[docsId, "#cdc699"]])));
    expect(swatch(1).style.backgroundColor).toBe("");
  });
});

describe("the Groups tab's header", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  afterEach(() => cleanup());

  it("is there only while Group is on", () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    act(() => useNamedQueryStore.getState().setEnabled(line.id, false));
    render(<GroupsTab />);
    expect(screen.getByText("No Groups tab")).toBeTruthy();
    act(() => useNamedQueryStore.getState().setEnabled(line.id, true));
    expect(screen.getByTestId("groups-count")).toBeTruthy();
  });

  it("counts the Groups and changes nothing about the Grouping: no key words, no switches (R15)", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupsTab />);
    await waitFor(() => expect(screen.getByTestId("groups-count").textContent).toBe("2 groups"));
    expect(screen.queryByText("Group by")).toBeNull();
    expect(screen.queryByRole("button", { name: /Group by key/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a key to nest by" })).toBeNull();
    expect(screen.queryByText("then")).toBeNull();
    expect(screen.queryByRole("button", { name: "Arrange" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Outline" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Colour nodes" })).toBeNull();
  });

  it("with neither switch on, points to the Group menu to list the Groups", () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupingFlag(line.id, "arrange", false);
    setGroupingFlag(line.id, "outline", false);
    render(<GroupsTab />);
    expect(screen.getByText("Turn on Arrange or Outline in the Group menu to list the Groups.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Groups" })).toBeNull();
  });
});

describe("the legend before an algorithm's first result (#126)", () => {
  afterEach(() => cleanup());

  it("says it is finding the Groups, and counts nothing yet", () => {
    useNamedQueryStore.setState({ queries: [], status: {} });
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    render(
      <GroupLegend
        line={line}
        result={{
          queryId: line.id,
          handle: line.handle,
          spec: { keys: line.producer.keys },
          groups: [],
          membership: new Map(),
          character: "category",
          pending: "first",
        }}
      />
    );
    expect(screen.getByText("Finding the Groups…")).toBeTruthy();
  });
});

// #185: a hide stays while its Group is away. A Louvain Group is named by one member
// (`louvain:<smallest member>`), so it leaves when a Query line goes off and is back with it; a
// Group saved before #126 can also be one the id-sorted Louvain no longer finds. Either way the
// hide (a query on the frozen copy) hides nothing meanwhile, and the legend never drops one:
// the next hide or show of another Group leaves it alone.
describe("the legend and hidden Louvain Groups the graph does not have right now (#185)", () => {
  afterEach(() => cleanup());

  const louvainGroup = (id: string, label: string, memberCount: number) => ({
    id,
    label,
    level: 0,
    parentId: null,
    memberCount,
    keyIndex: 0,
    character: "category" as const,
    other: false,
  });

  const members = (groupId: string, ids: string[]) => ids.map((id): [string, string[]] => [id, [groupId]]);
  const A = { group: louvainGroup("louvain:a0", "Around a0", 4), members: members("louvain:a0", ["a0", "a1", "a2", "a3"]) };
  const B = { group: louvainGroup("louvain:b0", "Around b0", 3), members: members("louvain:b0", ["b0", "b1", "b2"]) };
  const C = { group: louvainGroup("louvain:c0", "Around c0", 2), members: members("louvain:c0", ["c0", "c1"]) };

  const addLine = () => {
    useNamedQueryStore.setState({ queries: [], status: {} });
    return setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] }).id;
  };
  const lineOf = (id: string) => groupingQueries(useNamedQueryStore.getState().queries).find((q) => q.id === id)!;
  const hides = () =>
    useNamedQueryStore
      .getState()
      .queries.filter((query) => query.action === "hide")
      .map((query) => (query.producer.kind === "pipeline" && query.producer.source.kind === "inGroup" ? query.producer.source.group : ""))
      .sort();
  /** The legend as the Groups tab draws it: the stored line and the Groups the graph has now. */
  const legend = (id: string, present: (typeof A)[], pending?: "refresh") => {
    const line = lineOf(id);
    return (
      <GroupLegend
        line={line}
        result={{
          queryId: line.id,
          handle: line.handle,
          spec: { keys: line.producer.keys },
          groups: present.map((entry) => entry.group),
          membership: new Map<string, readonly string[]>(present.flatMap((entry) => entry.members)),
          character: "category",
          ...(pending ? { pending } : {}),
        }}
      />
    );
  };

  it("keeps a hidden Group that left with a Query line, through the next eye and back", () => {
    const id = addLine();
    const view = render(legend(id, [A, B, C]));
    fireEvent.click(screen.getByRole("button", { name: "Hide Around b0" }));
    expect(hides()).toEqual(["louvain:b0"]);

    // A Query line goes off: its nodes leave, and Around b0 with them.
    view.rerender(legend(id, [A, C]));
    fireEvent.click(screen.getByRole("button", { name: "Hide Around c0" }));
    expect(hides()).toEqual(["louvain:b0", "louvain:c0"]);

    // The line comes back on: Around b0 is still hidden, and its eye shows it again.
    view.rerender(legend(id, [A, B, C]));
    expect(screen.getByRole("button", { name: "Show Around b0" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a hide naming a Group this graph never finds, on a hide and on a show", () => {
    const id = addLine();
    setGroupMembersEffect(id, { id: "louvain:zz-old", name: "Around zz" }, ["zz"], "hide", true);
    setGroupMembersEffect(id, { id: "louvain:a0", name: "Around a0" }, ["a0"], "hide", true);
    const view = render(legend(id, [A, B]));
    fireEvent.click(screen.getByRole("button", { name: "Hide Around b0" }));
    expect(hides()).toEqual(["louvain:a0", "louvain:b0", "louvain:zz-old"]);
    view.rerender(legend(id, [A, B]));
    fireEvent.click(screen.getByRole("button", { name: "Show Around a0" }));
    expect(hides()).toEqual(["louvain:b0", "louvain:zz-old"]);
  });

  it("keeps them while the Groups are still the last graph's", () => {
    const id = addLine();
    setGroupMembersEffect(id, { id: "louvain:zz-old", name: "Around zz" }, ["zz"], "hide", true);
    render(legend(id, [A, B], "refresh"));
    fireEvent.click(screen.getByRole("button", { name: "Hide Around b0" }));
    expect(hides()).toEqual(["louvain:b0", "louvain:zz-old"]);
  });
});

it("never shows a kept copy: the tab is the live line's", () => {
  useNamedQueryStore.setState({ queries: [], status: {} });
  seedDrawnGrouping({ keys: [{ kind: "folder" }] }, { arrange: false, outline: false });
  render(<GroupsTab />);
  expect(screen.getByText("No Groups tab")).toBeTruthy();
  cleanup();
});
