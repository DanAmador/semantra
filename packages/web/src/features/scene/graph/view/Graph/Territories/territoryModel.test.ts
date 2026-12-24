import { beforeEach, describe, expect, it } from "vitest";

import { territoryCardLines } from "./territoryCard";
import {
  buildTerritoryModel,
  outlineKeyOf,
  pointedRegions,
  territoryCardFor,
  territoryCardForGroup,
  territoryGroupColors,
  territoryNameEntries,
  foldedNameKeys,
} from "./territoryModel";
import { selectOutlineHiddenTerritories } from "./territoryQuery";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { setLiveGrouping, setGroupTerritoryHidden, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";

type Brain = ReturnType<typeof createGraphologyBrain>;

const addNode = (brain: Brain, id: string, properties: Record<string, unknown>) =>
  brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Thing", active: true, properties });

const addEdge = (brain: Brain, source: string, target: string) =>
  brain.mutate.addEdge(`${source}->${target}`, source, target, {
    id: `${source}->${target}`,
    source,
    target,
    type: "links",
    active: true,
  });

/**
 * Twelve nodes in two folders, `src/app` and `src/lib`, and three communities that cut across
 * them: "Alpha" and "Beta" live in `src/app`, "Gamma" in `src/lib`.
 */
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string, community: number, name: string) =>
    addNode(brain, id, { source_file: `src/${folder}/${id}.ts`, community, community_name: name });
  for (const id of ["a0", "a1", "a2", "a3"]) place(id, "app", 1, "Alpha");
  for (const id of ["b0", "b1", "b2"]) place(id, "app", 2, "Beta");
  for (const id of ["c0", "c1", "c2", "c3", "c4"]) place(id, "lib", 3, "Gamma");
  for (const [s, t] of [["a0", "a1"], ["a1", "a2"], ["b0", "b1"], ["c0", "c1"], ["a0", "c0"], ["b2", "c2"]]) {
    addEdge(brain, s!, t!);
  }
  return brain;
};

const community = { kind: "field", field: "community" } as const;
const folder = { kind: "folder" } as const;

const outlineOf = (brain: Brain) => getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
const regionNames = (brain: Brain) =>
  buildTerritoryModel(brain, outlineOf(brain)).territories.regions.map((region) => region.name);

describe("buildTerritoryModel: territories draw the Outline Grouping (#124)", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());

  it("draws the Groups of the Grouping holding Outline, and follows a switch", () => {
    const brain = codeGraph();
    const byCommunity = seedDrawnGrouping({ keys: [community] });
    expect(regionNames(brain)).toEqual(["Gamma", "Alpha", "Beta"]);

    // A Grouping switched on later takes both switches.
    setLiveGrouping({ keys: [folder] });
    expect(regionNames(brain).sort()).toEqual(["app", "lib"]);

    // Outline back on the community line: the folder line keeps Arrange, territories follow Outline.
    setGroupingFlag(byCommunity.id, "outline", true);
    expect(regionNames(brain)).toEqual(["Gamma", "Alpha", "Beta"]);
  });

  it("gives a flat Grouping one hue unit per region, linked where the graph links them", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const model = buildTerritoryModel(brain, outlineOf(brain));
    expect(model.familyKeys).toHaveLength(3);
    expect([...model.unitOfRegion]).toEqual([0, 1, 2]);
    expect([...model.shadeOfRegion]).toEqual([0, 0, 0]);
    const gamma = model.territories.families.findIndex((family) => family.name === "Gamma");
    const alpha = model.territories.families.findIndex((family) => family.name === "Alpha");
    expect(model.graphAdjacency[gamma]).toContain(alpha);
    expect(model.degreeByNode.get("a0")).toBe(2);
  });

  it("gives a nested Grouping hue families: the folder, its communities as shades of it", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const model = buildTerritoryModel(brain, outlineOf(brain));
    const { regions, families, nested } = model.territories;
    expect(nested).toBe(true);
    const app = families.find((family) => family.name === "app")!;
    const appRegions = app.regions.map((index) => regions[index]!.name);
    expect(appRegions).toEqual(["Alpha", "Beta"]);
    expect(app.regions.map((index) => model.unitOfRegion[index])).toEqual([app.index, app.index]);
    expect(app.regions.map((index) => model.shadeOfRegion[index])).toEqual([0, 1]);
    // Hue adjacency is between families: app and lib are linked by a0 -> c0.
    const lib = families.find((family) => family.name === "lib")!;
    expect(model.graphAdjacency[app.index]).toEqual([lib.index]);
  });

  it("builds a hover card for a region from its visible members only", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    brain.mutate.updateNode("a3", { active: false });
    const model = buildTerritoryModel(brain, outlineOf(brain));
    const alpha = model.territories.regions.findIndex((region) => region.name === "Alpha");
    expect(territoryCardFor(brain, model, { kind: "region", index: alpha })).toEqual({
      name: "Alpha",
      count: 3,
      topMembers: ["A0", "A1", "A2"],
      dominant: { basis: "folder", label: "src/app", count: 3 },
    });
    expect(territoryCardFor(brain, model, { kind: "region", index: 99 })).toBeNull();
  });

  it("counts a folded Group's hidden members on its hover and legend cards, not only its hub (scene-ux 089)", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    // Alpha folded into its hub a0: the fold hides the other three and marks each with its hub.
    brain.mutate.updateNode("a0", { foldMemberCount: 4, foldGroupId: "alpha", foldRung: 1 });
    for (const id of ["a1", "a2", "a3"]) brain.mutate.updateNode(id, { active: false, foldedInto: "a0" });
    // A member some other Query hides is not held by the fold, so it stays out of the count.
    brain.mutate.updateNode("b2", { active: false });
    const model = buildTerritoryModel(brain, outlineOf(brain));
    const alpha = model.territories.regions.findIndex((region) => region.name === "Alpha");
    const beta = model.territories.regions.findIndex((region) => region.name === "Beta");

    const card = territoryCardFor(brain, model, { kind: "region", index: alpha })!;
    expect(card.count).toBe(4);
    expect(territoryCardLines(card).count).toBe("4 nodes");
    expect(card.topMembers).toEqual(["A0", "A1", "A2"]);
    const groupId = model.territories.regions[alpha]!.groupId;
    expect(territoryCardLines(territoryCardForGroup(brain, model, groupId)!).count).toBe("4 nodes");
    expect(territoryCardFor(brain, model, { kind: "region", index: beta })!.count).toBe(2);
  });

  it("builds a family's card from all its members, naming the Groups inside it", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const model = buildTerritoryModel(brain, outlineOf(brain));
    const app = model.territories.families.find((family) => family.name === "app")!;
    const card = territoryCardFor(brain, model, { kind: "family", index: app.index });
    expect(card).toMatchObject({ name: "app", count: 7, inside: { count: 2, names: ["Alpha", "Beta"] } });
  });

  it("names each Group of a flat Grouping", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const entries = territoryNameEntries(buildTerritoryModel(brain, outlineOf(brain)));
    expect(entries.map((entry) => [entry.text, entry.tier, entry.count])).toEqual([
      ["Gamma", "region", 5],
      ["Alpha", "region", 4],
      ["Beta", "region", 3],
    ]);
  });

  it("names a nested Grouping's families, then the regions inside each", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const entries = territoryNameEntries(buildTerritoryModel(brain, outlineOf(brain)));
    expect(entries.map((entry) => [entry.text, entry.tier, entry.target.kind])).toEqual([
      ["app", "family", "family"],
      ["Alpha", "inner", "region"],
      ["Beta", "inner", "region"],
      ["lib", "family", "family"],
      ["Gamma", "inner", "region"],
    ]);
  });
});


describe("foldedNameKeys (scene-ux 091)", () => {
  it("drops the names of Groups the fold folded into a hub, and keeps the others", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const outline = outlineOf(brain);
    const model = buildTerritoryModel(brain, outline);
    const entries = territoryNameEntries(model);
    const groupOf = (text: string) => outline.groups.find((group) => group.label === text)!.id;
    const names = (folded: string[]) =>
      entries.filter((entry) => foldedNameKeys(model, entries, new Set(folded.map(groupOf))).has(entry.key)).map((entry) => entry.text);
    expect(names([])).toEqual([]);
    expect(names(["app"])).toEqual(["app"]);
    expect(names(["Alpha", "lib"])).toEqual(["Alpha", "lib"]);

    // In a host's pane the Groups inside a folded one lose their names too.
    const app = new Set([groupOf("app")]);
    const inside = entries.filter((entry) => foldedNameKeys(model, entries, app, true).has(entry.key)).map((entry) => entry.text);
    expect(inside).toContain("Alpha");
    expect(inside).not.toContain("lib");
  });
});


describe("the legend's hookups (#129 part 2a)", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());
  const queries = () => useNamedQueryStore.getState().queries;

  it("reads the Outline line's hidden territories", () => {
    expect(selectOutlineHiddenTerritories(queries())).toEqual([]);
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [community] });
    const beta = outlineOf(brain).groups.find((group) => group.label === "Beta")!;
    setGroupTerritoryHidden(line.id, beta.id, true);
    expect(selectOutlineHiddenTerritories(queries())).toEqual([beta.id]);
  });

  it("draws no territory and no name for a hidden Group, and keeps its nodes", () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [community] });
    const beta = outlineOf(brain).groups.find((group) => group.label === "Beta")!;
    setGroupTerritoryHidden(line.id, beta.id, true);
    const model = buildTerritoryModel(brain, outlineOf(brain), selectOutlineHiddenTerritories(queries()));
    expect(model.territories.regions.map((region) => region.name)).toEqual(["Gamma", "Alpha"]);
    expect(territoryNameEntries(model).map((entry) => entry.text)).toEqual(["Gamma", "Alpha"]);
    expect(model.territories.regionIndexByNode.has("b0")).toBe(false);
    expect(brain.graph.hasNode("b0")).toBe(true);
    expect(model.hiddenKey).toBe(beta.id);
  });

  it("finds the regions a legend row points at: a region, a family, or everything under a folder", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const outline = outlineOf(brain);
    const model = buildTerritoryModel(brain, outline);
    const regionNamed = (name: string) => model.territories.regions.findIndex((region) => region.name === name);
    const groupNamed = (label: string) => outline.groups.find((group) => group.label === label)!.id;

    expect([...pointedRegions(model, groupNamed("Beta"))]).toEqual([regionNamed("Beta")]);
    expect([...pointedRegions(model, groupNamed("app"))].sort()).toEqual([regionNamed("Alpha"), regionNamed("Beta")].sort());
    // `src` holds every folder: every region lights.
    expect(pointedRegions(model, groupNamed("src")).size).toBe(model.territories.regions.length);
    expect(pointedRegions(model, "no-such-group").size).toBe(0);
  });

  it("builds the hover card for any Group a legend row points at", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const outline = outlineOf(brain);
    const model = buildTerritoryModel(brain, outline);
    const app = outline.groups.find((group) => group.label === "app")!;
    expect(territoryCardForGroup(brain, model, app.id)).toMatchObject({
      name: "app",
      count: 7,
      inside: { count: 2, names: ["Alpha", "Beta"] },
    });
    expect(territoryCardForGroup(brain, model, "no-such-group")).toBeNull();
  });

  it("publishes a colour per Group id: families first, in the family hue; regions and folders in between in their own", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const outline = outlineOf(brain);
    const model = buildTerritoryModel(brain, outline);
    const colors = model.territories.regions.map((_region, index) => `#00000${index}`);
    const map = territoryGroupColors(model, outline.groups, colors);
    const idOf = (label: string) => outline.groups.find((group) => group.label === label)!.id;
    const familyIds = model.territories.families.map((family) => family.groupId);
    expect([...map.keys()].slice(0, familyIds.length)).toEqual(familyIds);
    const app = model.territories.families.find((family) => family.name === "app")!;
    expect(map.get(app.groupId)).toBe(colors[app.regions[0]!]);
    const betaRegion = model.territories.regions.findIndex(
      (region) => region.name === "Beta" && region.family === app.index,
    );
    expect(map.get(model.territories.regions[betaRegion]!.groupId)).toBe(colors[betaRegion]);
    // `src` spans every family: no single colour stands for it.
    expect(map.has(idOf("src"))).toBe(false);
  });

  it("keeps a hidden Group's last colour, so its legend row keeps its swatch", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const outline = outlineOf(brain);
    const beta = outline.groups.find((group) => group.label === "Beta")!;
    const model = buildTerritoryModel(brain, outline, [beta.id]);
    const map = territoryGroupColors(model, outline.groups, ["#111111", "#222222"], new Map([[beta.id, "#abcdef"]]));
    expect(map.get(beta.id)).toBe("#abcdef");
  });
});

describe("outlineKeyOf and a fold (ticket semantra/supernodes/045)", () => {
  const base = { queryId: "grouping:live", spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] } } as Parameters<typeof outlineKeyOf>[0];

  it("is a different Grouping to the territories for a different fold, and the same without one", () => {
    expect(outlineKeyOf(base)).toBe(outlineKeyOf({ ...base }));
    expect(outlineKeyOf({ ...base, foldKey: "1||" })).not.toBe(outlineKeyOf(base));
    expect(outlineKeyOf({ ...base, foldKey: "1||" })).not.toBe(outlineKeyOf({ ...base, foldKey: "2||" }));
    expect(outlineKeyOf({ ...base, foldKey: "1||" })).toBe(outlineKeyOf({ ...base, foldKey: "1||" }));
  });
});
