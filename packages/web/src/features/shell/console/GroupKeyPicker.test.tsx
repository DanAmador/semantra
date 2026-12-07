// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false, mockApiEnabled: false }));

import { groupCountLabel } from "./consoleCopy";
import { groupingRegionCount } from "./groupCounts";
import { COMMUNITIES_KEY } from "./groupingKeyLabels";
import { GroupKeyMenu } from "./GroupKeyMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import type { GroupingKey } from "@/entities/query/model/grouping";

// A vault of 40 notes with the keys the owner's menu lists: a folder, Kind, four fields that split
// into 3 to 10 groups, and links. Status covers every note in 4 groups, so it is the top field.
const STATUSES = ["open", "active", "done", "blocked"];
const SCENE = {
  nodes: Array.from({ length: 40 }, (_, index) => ({
    id: `n${index}`,
    label: `n${index}.md`,
    type: ["note", "task", "doc"][index % 3]!,
    properties: {
      path: `folder${index % 5}/n${index}.md`,
      status: STATUSES[index % 4]!,
      group: `g${index % 10}`,
      ...(index < 30 ? { project: `p${index % 6}` } : {}),
      ...(index < 12 ? { priority: ["A", "B", "C"][index % 3]! } : {}),
      // Past the 40% cap: no key.
      created: `2026-10-${index}`,
    },
  })),
  links: Array.from({ length: 12 }, (_, index) => ({
    id: `l${index}`,
    source: `n${index}`,
    target: `n${index + 1}`,
    type: "links to",
  })),
};

const folder: GroupingKey = { kind: "folder" };
const field = (name: string): GroupingKey => ({ kind: "field", field: name });

const labelOf = (row: HTMLElement) => row.querySelector("span span")?.textContent;
const rowLabels = () => screen.getAllByRole("menuitemradio").map(labelOf);

const stubFinger = (coarse: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: coarse && query === "(pointer: coarse)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const openMenu = (current: GroupingKey[] = [folder], onPick: (key: GroupingKey) => void = () => {}) => {
  render(
    <GroupKeyMenu
      spec={{ keys: current }}
      slot={0}
      title="Group by"
      triggerLabel="Group by key"
      trigger="key"
      onPick={onPick}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Group by key" }));
  return screen.getByRole("menu", { name: "Group by" });
};

const search = () => screen.getByRole("searchbox", { name: "Search the keys" }) as HTMLInputElement;

describe("the Group by key menu: a search over every key, the top 3 and Communities up front (#038)", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens on a search field, four rows and Show all with the count of the rest", () => {
    const menu = openMenu();
    expect(search().placeholder).toMatch(/^Search \d+ keys$/);
    expect(rowLabels()).toEqual(["Folder", "Kind", "Status", "Communities"]);
    // Folder, Kind, Status, Group, Project, Priority, Communities, Components, K-core, the links, "links to", Query lines.
    const all = Number(search().placeholder.match(/\d+/)![0]);
    expect(within(menu).getByRole("menuitem", { name: `Show all (${all - 4})` })).toBeTruthy();
  });

  it("shows each row's hint and how many Groups it makes, Communities counted like the Louvain it is", () => {
    openMenu();
    const status = screen.getByRole("menuitemradio", { name: /Status/ });
    expect(status.textContent).toContain("the status field");
    expect(status.textContent).toContain("4 groups");
    const communities = screen.getByRole("menuitemradio", { name: /Communities/ });
    expect(communities.textContent).toContain("groups found from the links");
    const brain = useGraphStore.getState().brain;
    expect(communities.textContent).toContain(groupCountLabel(groupingRegionCount(brain, { keys: [COMMUNITIES_KEY] })));
  });

  it("checks the current key, and adds it when the top 3 would hide it", () => {
    openMenu([field("priority")]);
    expect(rowLabels()).toEqual(["Folder", "Kind", "Status", "Communities", "Priority"]);
    const checked = screen.getAllByRole("menuitemradio").filter((row) => row.getAttribute("aria-checked") === "true");
    expect(checked.map(labelOf)).toEqual(["Priority"]);
  });

  it("checks Folder in place when it is the current key", () => {
    openMenu([folder]);
    const checked = screen.getAllByRole("menuitemradio").filter((row) => row.getAttribute("aria-checked") === "true");
    expect(checked.map(labelOf)).toEqual(["Folder"]);
    expect(rowLabels()).toHaveLength(4);
  });

  it("expands to every key with Show all, and folds back with Show fewer", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Show all/ }));
    // The four stay put; the rest follow in the engine's order.
    expect(rowLabels()).toEqual([
      "Folder",
      "Kind",
      "Status",
      "Communities",
      "Group",
      "Project",
      "Priority",
      "Components",
      "K-core",
      "Number of links in 4 bands",
      "Role",
      "Links to",
      "Query lines",
    ]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Show fewer" }));
    expect(rowLabels()).toEqual(["Folder", "Kind", "Status", "Communities"]);
  });

  it("filters every key as you type, the ones behind Show all included, and says when none match", () => {
    const menu = openMenu();
    fireEvent.change(search(), { target: { value: "sta" } });
    expect(rowLabels()).toEqual(["Status"]);
    // No Show all while searching: the search already covers every key.
    expect(within(menu).queryByRole("menuitem", { name: /Show/ })).toBeNull();

    fireEvent.change(search(), { target: { value: "pri" } });
    expect(rowLabels()).toEqual(["Priority"]);
    // A hint matches too: "layers" is K-core's.
    fireEvent.change(search(), { target: { value: "layers" } });
    expect(rowLabels()).toEqual(["K-core"]);

    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(screen.queryAllByRole("menuitemradio")).toHaveLength(0);
    const none = within(menu).getByText('No key matches "zzz".');
    expect(none.getAttribute("aria-disabled")).toBe("true");
    // The arrow keys pass over it.
    search().focus();
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(none);

    fireEvent.change(search(), { target: { value: "" } });
    expect(rowLabels()).toEqual(["Folder", "Kind", "Status", "Communities"]);
  });

  it("finds Communities by Louvain too, so the word earlier lines read still leads to it", () => {
    openMenu();
    fireEvent.change(search(), { target: { value: "louvain" } });
    expect(rowLabels()).toEqual(["Communities"]);
  });

  it("keeps the current key in a search that matches it, checked", () => {
    openMenu([field("priority")]);
    fireEvent.change(search(), { target: { value: "pr" } });
    expect(rowLabels()).toEqual(["Project", "Priority"]);
    expect(screen.getByRole("menuitemradio", { name: /Priority/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("picks on a click, and Enter in the search picks the first match", () => {
    const onPick = vi.fn();
    openMenu([folder], onPick);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Kind/ }));
    expect(onPick).toHaveBeenLastCalledWith(field("kind"));

    fireEvent.click(screen.getByRole("button", { name: "Group by key" }));
    fireEvent.change(search(), { target: { value: "sta" } });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith(field("status"));
  });

  it("does nothing on Enter before a search, so a stray Enter never changes the Grouping", () => {
    const onPick = vi.fn();
    openMenu([folder], onPick);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onPick).not.toHaveBeenCalled();
  });

  it("marks the row Enter would pick while you type", () => {
    openMenu();
    search().focus();
    fireEvent.change(search(), { target: { value: "sta" } });
    const first = screen.getByRole("menuitemradio", { name: /Status/ });
    expect(search().getAttribute("aria-activedescendant")).toBe(first.id);
    expect(first.className).toContain("bg-primary/[0.07]");
  });

  it("moves between the search field and the rows with the arrow keys, wrapping at the ends", () => {
    const menu = openMenu();
    const rows = within(menu).getAllByRole("menuitemradio");
    const show = within(menu).getByRole("menuitem", { name: /Show all/ });
    search().focus();

    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.keyDown(rows[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows[0]);
    // Past the first row is the search field again.
    fireEvent.keyDown(rows[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(search());

    // ArrowUp from the field goes to the last item, and past the last item is the field.
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    expect(document.activeElement).toBe(show);
    fireEvent.keyDown(show, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows.at(-1));
    fireEvent.keyDown(rows.at(-1)!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(show);
    fireEvent.keyDown(show, { key: "ArrowDown" });
    expect(document.activeElement).toBe(search());
  });

  it("sends a letter typed on a row back to the search field", () => {
    const menu = openMenu();
    const row = within(menu).getAllByRole("menuitemradio")[1]!;
    row.focus();
    fireEvent.keyDown(row, { key: "s" });
    expect(document.activeElement).toBe(search());
    // Space and Enter stay the row's own.
    row.focus();
    fireEvent.keyDown(row, { key: " " });
    expect(document.activeElement).toBe(row);
  });

  it("closes on Escape, from the search field or a row", async () => {
    openMenu();
    fireEvent.keyDown(search(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Group by" })).toBeNull());
    cleanup();

    const menu = openMenu();
    fireEvent.keyDown(within(menu).getAllByRole("menuitemradio")[0]!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Group by" })).toBeNull());
  });

  it("keeps Escape from reaching what the menu sits in", () => {
    const outside = vi.fn();
    render(
      <div role="presentation" onKeyDown={outside}>
        <GroupKeyMenu spec={{ keys: [folder] }} slot={0} title="Group by" triggerLabel="Group by key" trigger="key" onPick={() => {}} />
      </div>
    );
    fireEvent.click(screen.getByRole("button", { name: "Group by key" }));
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(outside).not.toHaveBeenCalled();
  });

  it("starts with the search field focused under a mouse, and leaves the keyboard down under a finger", async () => {
    stubFinger(false);
    openMenu();
    await waitFor(() => expect(document.activeElement).toBe(search()));
    cleanup();

    stubFinger(true);
    openMenu();
    await waitFor(() => expect(screen.getByRole("menu", { name: "Group by" })).toBeTruthy());
    expect(document.activeElement).not.toBe(search());
  });

  it("makes the rows and the search field big enough for a finger", () => {
    openMenu();
    const row = screen.getAllByRole("menuitemradio")[0]!;
    expect(row.className).toContain("[@media(pointer:coarse)]:min-h-[44px]");
    expect(search().className).toContain("[@media(pointer:coarse)]:text-base");
    expect(search().closest("label")!.className).toContain("[@media(pointer:coarse)]:h-11");
  });

  it("offers a key at a nesting level only when no other level uses it, and ranks the next in line", () => {
    render(
      <GroupKeyMenu spec={{ keys: [folder] }} slot={1} title="Then by" triggerLabel="Add a key" trigger="+ then" onPick={() => {}} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a key" }));
    // Folder is taken: the next three in rank are up front.
    expect(rowLabels()).toEqual(["Kind", "Status", "Group", "Communities"]);
  });

  it("uses no em dash and never says canvas", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Show all/ }));
    expect(menu.textContent).not.toMatch(/—|canvas/i);
    expect(search().placeholder).not.toMatch(/—/);
  });
});
