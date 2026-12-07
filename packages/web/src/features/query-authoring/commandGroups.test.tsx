// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandGroupsOf } from "./commandGroups";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { groupingQueries, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { parseCommandText, type QueryTextContext } from "@/entities/query/command/text";
import { isConsoleLine } from "@/entities/query/model/consoleLine";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { GroupMenu } from "@/features/interaction/ui/CanvasContextMenu/GroupMenu";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import type { TerritoryHoverGroup } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { buildTerritoryModel, territoryGroupFor } from "@/features/scene/graph/view/Graph/Territories/territoryModel";

// #124 (and #147's Tool rule: the same inputs give the same Query): `hide <group>` in the palette
// makes exactly the Query the Group menu's Hide makes for the same Group, and its Group names
// come from the active Grouping.

type Brain = ReturnType<typeof createGraphologyBrain>;

/** Seven nodes in two folders, with two communities that cut across them. */
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string, community: number) =>
    brain.mutate.addNode(id, {
      id,
      label: `${id}.ts`,
      type: "code",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts`, community, community_name: community === 1 ? "Auth" : "Storage" },
    });
  for (const id of ["a0", "a1", "a2", "a3"]) place(id, "app", 1);
  for (const id of ["c0", "c1", "c2"]) place(id, "lib", 2);
  return brain;
};

let brain: Brain;

const queries = () => useNamedQueryStore.getState().queries;
/** The frozen copy a Group's hide sits under (its id is new each time one is made). */
const copyOf = () => groupingQueries(queries()).find((line) => line.id !== LIVE_GROUPING_ID)!;
/** The queries with the copy's id named and the store's enable counter dropped, so two runs that each made a copy compare equal. */
const withCopyNamed = () => JSON.stringify(queries()).replaceAll(copyOf().id, "COPY").replace(/"enabledSeq":\d+/g, '"enabledSeq":0');
const outline = () => getActiveGroupings(brain, queries()).outline!;

/** The first territory's Group, as a right-click in it hands the Group menu. */
const menuGroup = (): TerritoryHoverGroup =>
  territoryGroupFor(buildTerritoryModel(brain, outline()), { kind: "region", index: 0 })!;

const paletteContext = (): QueryTextContext => ({
  knownKinds: ["code"],
  entities: [],
  dataSources: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  groups: commandGroupsOf(outline()),
});

const clickMenu = (group: TerritoryHoverGroup, item: string) => {
  render(<GroupMenu group={group} worldPosition={{ x: 0, y: 0, z: 0 }} screenPosition={{ x: 0, y: 0 }} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
  cleanup();
};

const runPalette = async (text: string) => {
  const [row] = parseCommandText(text, paletteContext());
  expect(row?.disabled).toBe(false);
  for (const command of row!.commands) await runQueryCommand(command);
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  brain = codeGraph();
  useGraphStore.setState({ brain });
});
afterEach(cleanup);

describe("the palette's Groups", () => {
  it("are the active Grouping's Groups, named as the map names them", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const names = commandGroupsOf(outline()).map((group) => group.name);
    expect(names).toEqual(expect.arrayContaining(["app", "lib"]));
    expect(commandGroupsOf(outline()).every((group) => group.structural)).toBe(true);
  });
});

describe("`hide <group>` makes the Group menu's Query", () => {
  it("for a folder: the same hide Query over the same members", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = menuGroup();

    clickMenu(group, `Hide ${group.name}`);
    const fromMenu = withCopyNamed();
    clickMenu(group, `Show ${group.name}`);
    expect(queries().some((query) => query.action === "hide")).toBe(false);

    await runPalette(`hide ${group.name}`);
    expect(withCopyNamed()).toEqual(fromMenu);
    expect(queries().some((query) => query.action === "hide")).toBe(true);

    // And `show <group>` takes it back, as the menu's Show does.
    await runPalette(`show ${group.name}`);
    expect(queries().some((query) => query.action === "hide")).toBe(false);
  });

  it("for a category: the same hide Query, on a frozen copy, not a territory hide", async () => {
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const group = menuGroup();
    expect(group.structural).toBe(false);

    clickMenu(group, `Hide ${group.name}`);
    const fromMenu = withCopyNamed();
    expect(queries().filter((query) => query.action === "hide")).toHaveLength(1);
    clickMenu(group, `Show ${group.name}`);

    await runPalette(`hide group:${group.name}`);
    expect(withCopyNamed()).toEqual(fromMenu);
    expect(queries().find((query) => query.id === LIVE_GROUPING_ID)!.producer).not.toHaveProperty("hiddenTerritories");
  });
});

describe("`highlight <group>`", () => {
  it("highlights the Group's members through one Query under a frozen copy, listed in Scene Queries", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = menuGroup();
    await runPalette(`highlight ${group.name}`);
    const highlight = queries().find((query) => query.action === "highlight");
    expect(highlight).toMatchObject({
      origin: "user",
      parentId: copyOf().id,
      producer: { kind: "pipeline", source: { kind: "inGroup", grouping: copyOf().id, group: group.groupId } },
    });
    // A line the user can switch or remove, as the hide is.
    expect(isConsoleLine(highlight!)).toBe(true);
    await runPalette(`hide ${group.name}`);
    expect(queries().filter(isConsoleLine).map((query) => query.action)).toEqual(expect.arrayContaining(["highlight", "hide"]));
  });
});
