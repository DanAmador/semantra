import { inferMapping, type Mapping } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import {
  importBike,
  importBikeLiaison,
  importGraphify,
  importJson,
  reread,
  resetImports,
} from "./__fixtures__/importedDatasets";
import { MEANING_WORDS, ROLE_WORDS, mappingView, type MappingView, type ViewKind } from "./mappingView";

beforeEach(resetImports);

const kindOf = (view: MappingView, key: string): ViewKind => {
  const kind = view.kinds.find((entry) => entry.key === key);
  if (!kind) throw new Error(`no kind ${key}`);
  return kind;
};
const relationOf = (view: MappingView, key: string) => {
  const relation = view.relations.find((entry) => entry.key === key);
  if (!relation) throw new Error(`no relation ${key}`);
  return relation;
};
const fieldOf = (kind: ViewKind, shown: string) => {
  const field = kind.fields.find((entry) => entry.shown === shown);
  if (!field) throw new Error(`no field ${shown} in ${kind.key}`);
  return field;
};
const rolesOf = (kind: ViewKind): Record<string, string> =>
  Object.fromEntries(kind.fields.map((field) => [field.shown, field.role]));

describe("the words", () => {
  it("names the ten roles and the four meanings", () => {
    expect(ROLE_WORDS).toEqual({
      name: "Name",
      group: "Group by",
      place: "Place",
      measure: "Measure",
      path: "Folder path",
      description: "Description",
      reference: "Points at",
      id: "Id",
      keep: "Just keep",
      hide: "Hide",
    });
    expect(MEANING_WORDS).toEqual({
      containment: "contains",
      dependency: "depends on",
      similarity: "is like",
      unknown: "links",
    });
  });
});

describe("mappingView on the toy bike's liaison graph and metadata", () => {
  it("counts the files, nodes, links and placed nodes, under the name the files give the model", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view).toMatchObject({ title: "Toy Bike", fileCount: 2, nodeCount: 10, linkCount: 14, placedCount: 5 });
    expect(view.leftOut).toEqual([]);
  });

  it("says where each kind comes from, most nodes first", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view.kinds.map((kind) => [kind.key, kind.name, kind.count])).toEqual([
      ["Part", "Part", 6],
      ["Part group", "Part group", 4],
    ]);
    expect(kindOf(view, "Part").sources).toEqual([
      { file: "Toy Bike_liaison_graph.json", key: "nodes", how: "by gltf_index" },
      { file: "Toy Bike_metadata.json", key: "parts", how: "by key" },
    ]);
    expect(kindOf(view, "Part").matchedOn).toBe("gltf_index");
    expect(kindOf(view, "Part group").sources).toEqual([
      { file: "Toy Bike_metadata.json", key: "partGroups", how: "by key" },
    ]);
    expect(kindOf(view, "Part group").matchedOn).toBeNull();
  });

  it("cuts both kinds' part^assembly names at ^, and nothing is renamed", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view.kinds.map((kind) => [kind.cut, kind.initialCut, kind.guessCut, kind.renamed])).toEqual([
      [true, true, true, false],
      [true, true, true, false],
    ]);
  });

  it("gives each field its first guess, in role order, and leaves out the kind field the files are joined by", async () => {
    const dataset = await importBike();
    const part = kindOf(mappingView(dataset, dataset.fileMapping), "Part");
    expect(part.fields.map((field) => [field.shown, field.role])).toEqual([
      ["name", "name"],
      ["assembly", "group"],
      ["center", "place"],
      ["solidIndex", "measure"],
      ["volume", "measure"],
      ["gltfIndex", "id"],
      ["gltf_index", "id"],
      ["id", "id"],
      ["degree", "keep"],
      ["fastener_fastener_confidence", "keep"],
      ["fastener_predicted_label", "keep"],
      ["part_name", "keep"],
    ]);
    for (const field of part.fields) {
      expect(field.initialRole).toBe(field.role);
      expect(field.guess).toBe(field.role);
    }
  });

  it("places a Part at its center, which the Dataset stores as its position", async () => {
    const dataset = await importBike();
    const place = fieldOf(kindOf(mappingView(dataset, dataset.fileMapping), "Part"), "center");
    expect(place).toEqual({
      name: "position",
      shown: "center",
      type: "array",
      distinct: 5,
      role: "place",
      initialRole: "place",
      guess: "place",
      samples: [
        [0, 0, 0],
        [0, 1, 0],
        [0, 1, 0.1],
      ],
    });
  });

  it("samples up to three different values of a field from the kind's nodes", async () => {
    const dataset = await importBike();
    const part = kindOf(mappingView(dataset, dataset.fileMapping), "Part");
    expect(fieldOf(part, "name").samples).toEqual([
      "Frame_^Bike(1)_Bike_Std",
      "Fork_^Bike(1)_Bike_Std",
      "Bolt M5_^Bolts_Bike_Std",
    ]);
    expect(fieldOf(part, "fastener_predicted_label").samples).toEqual(["other", "bolt"]);
    expect(fieldOf(part, "degree")).toMatchObject({ type: "number", distinct: 1, samples: [1] });
  });

  it("reads contains as containment from the part groups' lists, and the contacts as links from the edges", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view.relations.map((relation) => relation.key)).toEqual([
      "contains",
      "interference",
      "physical_contact",
      "clearance",
    ]);
    expect(relationOf(view, "contains")).toEqual({
      key: "contains",
      name: "contains",
      count: 9,
      meaning: "containment",
      initialMeaning: "containment",
      guess: "containment",
      flipped: false,
      initialFlipped: false,
      pairs: [
        { from: "Part group", to: "Part", count: 6 },
        { from: "Part group", to: "Part group", count: 3 },
      ],
      via: "parts in Part group and assemblies in Part group",
      renamed: false,
    });
    expect(relationOf(view, "interference")).toMatchObject({
      meaning: "unknown",
      initialMeaning: "unknown",
      pairs: [{ from: "Part", to: "Part", count: 2 }],
      via: "edges where contact_type is “interference”",
    });
    expect(relationOf(view, "physical_contact")).toMatchObject({
      meaning: "unknown",
      via: "edges where contact_type is “physical_contact”",
    });
    expect(relationOf(view, "clearance")).toMatchObject({
      meaning: "unknown",
      via: "edges where contact_type is “clearance”",
    });
  });

  it("counts no change for the inferred Mapping, and two after a rename and a meaning change", async () => {
    const dataset = await importBike();
    const initial = inferMapping(dataset.files);
    expect(mappingView(dataset, initial).changeCount).toBe(0);

    const corrected: Mapping = {
      ...initial,
      readings: {
        kinds: [{ kind: "Part", rename: "Component", roles: {} }],
        relations: [{ relation: "interference", meaning: "similarity" }],
      },
    };
    const view = mappingView(await reread(dataset, corrected), initial);

    expect(view.changeCount).toBe(2);
    expect(kindOf(view, "Part")).toMatchObject({ name: "Component", renamed: true, count: 6 });
    expect(relationOf(view, "interference")).toMatchObject({ meaning: "similarity", initialMeaning: "unknown" });
    // Pairs name kinds by their key, so a rename leaves them as they were.
    expect(relationOf(view, "contains").pairs[0]).toEqual({ from: "Part group", to: "Part", count: 6 });
    // Nothing else moved.
    expect(rolesOf(kindOf(view, "Part"))).toEqual(rolesOf(kindOf(mappingView(dataset, initial), "Part")));
  });

  it("keeps a hidden field in the list, with its first guess and samples, so it can be shown again", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const corrected: Mapping = {
      ...initial,
      readings: { kinds: [{ kind: "Part", roles: { volume: "hide" } }], relations: [] },
    };
    const view = mappingView(await reread(dataset, corrected), initial);

    expect(fieldOf(kindOf(view, "Part"), "volume")).toEqual({
      name: "volume",
      shown: "volume",
      type: "number",
      distinct: 6,
      role: "hide",
      initialRole: "measure",
      guess: "measure",
      samples: [0.001, 0.002, 0.003],
    });
    expect(kindOf(view, "Part").fields.at(-1)?.shown).toBe("volume");
    expect(view.changeCount).toBe(1);
  });

  it("keeps the first guesses of the files read without corrections, whatever the initial Mapping says", async () => {
    const dataset = await importBike();
    const ready: Mapping = {
      ...dataset.fileMapping,
      readings: { kinds: [{ kind: "Part", roles: { volume: "keep", degree: "group" } }], relations: [] },
    };
    const part = kindOf(mappingView(await reread(dataset, ready), ready), "Part");
    expect(fieldOf(part, "volume")).toMatchObject({ role: "keep", initialRole: "keep", guess: "measure" });
    expect(fieldOf(part, "degree")).toMatchObject({ role: "group", initialRole: "group", guess: "keep" });
  });

  it("profiles a field hidden now and before as the data suggests", async () => {
    const dataset = await importBike();
    const hidden: Mapping = {
      ...dataset.fileMapping,
      readings: { kinds: [{ kind: "Part", roles: { volume: "hide" } }], relations: [] },
    };
    const view = mappingView(await reread(dataset, hidden), hidden);
    expect(fieldOf(kindOf(view, "Part"), "volume")).toMatchObject({
      type: "number",
      role: "hide",
      initialRole: "hide",
      samples: [0.001, 0.002, 0.003],
    });
    expect(view.changeCount).toBe(0);
  });

  it("counts a Name without ^ as the Name's change only, though it has no cut", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const renamed: Mapping = {
      ...initial,
      readings: { kinds: [{ kind: "Part", roles: { name: "keep", fastener_predicted_label: "name" } }], relations: [] },
    };
    const view = mappingView(await reread(dataset, renamed), initial);
    expect(kindOf(view, "Part")).toMatchObject({ cut: null, initialCut: true });
    expect(view.changeCount).toBe(2);
  });

  it("follows the Place to another field, and keeps the old one as a plain field", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const moved: Mapping = {
      ...initial,
      readings: { kinds: [{ kind: "Part", roles: { center: "keep", solidIndex: "place" } }], relations: [] },
    };
    const part = kindOf(mappingView(await reread(dataset, moved), initial), "Part");
    expect(fieldOf(part, "solidIndex")).toMatchObject({ name: "solidIndex", role: "place", initialRole: "measure" });
    expect(fieldOf(part, "center")).toMatchObject({ name: "center", type: "array", role: "keep", initialRole: "place" });
  });

  it("keeps what the files suggest a relation means and whether names are cut, whatever the readings say", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const corrected: Mapping = {
      ...initial,
      readings: {
        kinds: [{ kind: "Part", roles: {}, cutAtCaret: false }],
        relations: [
          { relation: "contains", meaning: "similarity" },
          // A name that says "similar" reads as is like, with no meaning written.
          { relation: "interference", rename: "similar parts", meaning: "unknown" },
        ],
      },
    };
    const view = mappingView(await reread(dataset, corrected), initial);
    expect(kindOf(view, "Part")).toMatchObject({ cut: false, guessCut: true });
    expect(relationOf(view, "contains")).toMatchObject({ meaning: "similarity", guess: "containment" });
    expect(relationOf(view, "interference")).toMatchObject({ meaning: "unknown", initialMeaning: "unknown", guess: "similarity" });
  });

  it("marks a flipped containment, with its pairs read the new way round", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const corrected: Mapping = {
      ...initial,
      readings: { kinds: [], relations: [{ relation: "contains", flipped: true }] },
    };
    const view = mappingView(await reread(dataset, corrected), initial);

    expect(relationOf(view, "contains")).toMatchObject({
      meaning: "containment",
      flipped: true,
      initialFlipped: false,
      pairs: [
        { from: "Part", to: "Part group", count: 6 },
        { from: "Part group", to: "Part group", count: 3 },
      ],
    });
    expect(view.changeCount).toBe(1);
  });
});

describe("mappingView on one node-link file", () => {
  it("names nodes without a kind Node, from the file's nodes, with relations from its edges", async () => {
    const dataset = await importBikeLiaison();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view).toMatchObject({ title: "Toy Bike_liaison_graph", fileCount: 1, nodeCount: 6, linkCount: 5 });
    expect(view.kinds).toHaveLength(1);
    expect(kindOf(view, "")).toMatchObject({
      name: "Node",
      count: 6,
      sources: [{ file: "Toy Bike_liaison_graph.json", key: "nodes", how: "all of them" }],
      matchedOn: null,
      cut: true,
    });
    expect(relationOf(view, "interference")).toMatchObject({
      pairs: [{ from: "", to: "", count: 2 }],
      via: "edges where contact_type is “interference”",
    });
  });

  it("reads a Place from two fields as x,y, and lists them as plain fields once it is off", async () => {
    const points = {
      nodes: [
        { id: "a", name: "Alpha", x: 0, y: 0 },
        { id: "b", name: "Beta", x: 1, y: 2 },
        { id: "c", name: "Gamma", x: 3, y: 1 },
      ],
      links: [{ source: "a", target: "b" }],
    };
    const dataset = await importJson("points.json", points);
    const initial = dataset.fileMapping;
    const view = mappingView(dataset, initial);
    expect(view.placedCount).toBe(3);
    const node = kindOf(view, "");
    expect(node.fields.map((field) => field.shown)).not.toContain("x");
    expect(fieldOf(node, "x,y")).toMatchObject({
      name: "position",
      role: "place",
      guess: "place",
      samples: [
        [0, 0, 0],
        [1, 2, 0],
        [3, 1, 0],
      ],
    });

    const off: Mapping = { ...initial, readings: { kinds: [{ kind: "", roles: { "x,y": "keep" } }], relations: [] } };
    const unplaced = kindOf(mappingView(await reread(dataset, off), initial), "");
    expect(fieldOf(unplaced, "x,y")).toMatchObject({ name: "position", role: "keep", initialRole: "place" });
    expect(fieldOf(unplaced, "x")).toMatchObject({ type: "number", samples: [0, 1, 3] });
    expect(fieldOf(unplaced, "y")).toMatchObject({ type: "number", samples: [0, 2, 1] });
  });

  it("lists the fields left out because they hold lists of lists", async () => {
    const dataset = await importJson("boxes.json", {
      nodes: [
        { id: "a", name: "A", bbox: [[0, 0], [1, 1]] },
        { id: "b", name: "B", bbox: [[1, 1], [2, 2]] },
      ],
      links: [{ source: "a", target: "b" }],
    });
    expect(mappingView(dataset, dataset.fileMapping).leftOut).toEqual(["bbox"]);
  });
});

describe("mappingView on the Graphify sample", () => {
  it("takes its kinds from the Blueprint, each from the nodes where file_type names it", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view.kinds.map((kind) => [kind.key, kind.count])).toEqual([
      ["code", 351],
      ["concept", 30],
      ["rationale", 10],
      ["document", 2],
    ]);
    expect(kindOf(view, "code").sources).toEqual([
      { file: "graph.json", key: "nodes", how: "where file_type is “code”" },
    ]);
    expect(kindOf(view, "code").cut).toBeNull();
  });

  it("groups by community and just keeps community_name", async () => {
    const dataset = await importGraphify();
    const code = kindOf(mappingView(dataset, dataset.fileMapping), "code");
    // Read with Graphify's ready mapping (#141), which hides the id and kind fields as Graphify does.
    expect(rolesOf(code)).toEqual({
      label: "name",
      community: "group",
      source_file: "path",
      community_name: "keep",
      source_location: "keep",
      file_type: "hide",
      id: "hide",
    });
    // The Name and the id are read off the node, not its properties.
    expect(fieldOf(code, "label").samples).toHaveLength(3);
    expect(fieldOf(code, "id").samples).toHaveLength(3);
  });

  it("reads each relation from the links' relation field, with its meaning", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(view.relations).toHaveLength(9);
    expect(relationOf(view, "calls")).toMatchObject({
      meaning: "dependency",
      via: "links where relation is “calls”",
      pairs: [{ from: "code", to: "code", count: 195 }],
    });
    expect(relationOf(view, "contains").meaning).toBe("containment");
    expect(relationOf(view, "semantically_similar_to").meaning).toBe("similarity");
    expect(view.changeCount).toBe(0);
  });
});
