// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  applyMapping,
  canJoinGraphFiles,
  inferMapping,
  parseGraphFiles,
  upgradeMapping,
  type Mapping,
  type MappingV1,
} from "../../../src/graph/adapters/graphFiles";
import { parseNodeLink } from "../../../src/graph/adapters/nodeLink";

import { files, liaison, linksOf, metadata, nodeById, type Row } from "./bikeFiles";

/**
 * Several JSON files, one graph (owner, 2026-09-28): the made-up toy bike in `bikeFiles.ts`,
 * a liaison graph and its metadata, joins on the part index into one graph of kinds, and the
 * id lists become `contains` relations.
 */

describe("parseGraphFiles on one node-link file", () => {
  it("imports it exactly as parseNodeLink does", () => {
    const json = liaison();
    expect(parseGraphFiles([{ name: "bike.json", json }])).toEqual(parseNodeLink(json));
  });
});

describe("a liaison graph and its metadata, dropped together", () => {
  const result = parseGraphFiles(files());

  it("joins them on the part index: one node per part, plus one per part group", () => {
    expect(result.stats.kindCounts).toEqual({ Part: 6, "Part group": 4 });
    expect(result.payload.nodes.map((node) => node.id)).toEqual(["0", "1", "2", "3", "5", "6", "10", "11", "12", "13"]);
  });

  it("keeps both files' fields on each part, flattened", () => {
    expect(nodeById(result, "2").properties).toMatchObject({
      degree: 1,
      part_name: "Bolt M5_^Bolts_Bike_Std",
      volume: 0.003,
      fastener_predicted_label: "bolt",
      kind: "Part",
    });
  });

  it("labels parts and groups by the text before ^", () => {
    expect(nodeById(result, "2").label).toBe("Bolt M5");
    expect(nodeById(result, "11").label).toBe("Bolts");
    expect(nodeById(result, "13").label).toBe("Toy Bike");
  });

  it("turns each group's lists of parts and groups into contains links, group to member", () => {
    expect(linksOf(result, "contains")).toEqual([
      "10>0", "10>1", "11>2", "11>3", "12>5", "12>6", "13>10", "13>11", "13>12",
    ].sort());
    expect(nodeById(result, "10").properties).not.toHaveProperty("parts");
    expect(nodeById(result, "13").properties).not.toHaveProperty("assemblies");
  });

  it("keeps the contacts, each with its kind", () => {
    expect(linksOf(result, "interference")).toEqual(["1>2", "1>3"]);
    expect(linksOf(result, "clearance")).toEqual(["5>6"]);
    expect(result.stats.relationCounts).toMatchObject({ contains: 9, interference: 2, physical_contact: 2, clearance: 1 });
  });

  it("reads each part's centre as its position; a part or group without one has none", () => {
    expect(result.mapping.position).toBe("center");
    expect(nodeById(result, "2").properties?.position).toEqual([0, 1, 0.1]);
    expect(nodeById(result, "5").properties).not.toHaveProperty("position");
    expect(nodeById(result, "10").properties).not.toHaveProperty("position");
  });

  it("builds a Blueprint with both kinds and a contains relation that builds a Hierarchy", () => {
    expect(result.blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      ["Part", 6],
      ["Part group", 4],
    ]);
    const contains = result.blueprint.relations.find((relation) => relation.name === "contains");
    expect(contains).toMatchObject({ character: "containment", count: 9 });
  });

  it("does not take a number that happens to match an index as a reference", () => {
    // solidIndex values 2..8 hit part indices, but only a list, or a name that says so, refers.
    expect(result.payload.links.some((link) => link.type === "solidIndex")).toBe(false);
    expect(nodeById(result, "0").properties?.solidIndex).toBe(2);
  });

  it("takes the files' own name for the graph", () => {
    expect(result.name).toBe("Toy Bike");
  });
});

describe("a metadata file alone", () => {
  it("imports its parts and groups, linked by what each group lists", () => {
    const result = parseGraphFiles([{ name: "Toy Bike_metadata.json", json: metadata() }]);
    expect(result.stats.kindCounts).toEqual({ Part: 6, "Part group": 4 });
    expect(linksOf(result, "contains")).toHaveLength(9);
    expect(result.name).toBe("Toy Bike");
  });
});

describe("canJoinGraphFiles", () => {
  it("is true when the files describe the same records", () => {
    expect(canJoinGraphFiles(files())).toBe(true);
  });

  it("is false when they share no ids, so each imports on its own", () => {
    const other = { nodes: [{ id: "x" }, { id: "y" }], links: [{ source: "x", target: "y" }] };
    expect(canJoinGraphFiles([files()[0]!, { name: "other.json", json: other }])).toBe(false);
  });
});

describe("kinds whose ids collide", () => {
  const shop = () =>
    parseGraphFiles([
      {
        name: "shop.json",
        json: {
          racks: [{ id: 1, name: "Top" }, { id: 2, name: "Low" }],
          boxes: [
            { id: 1, name: "Nails", rack_ids: [1] },
            { id: 2, name: "Screws", rack_ids: [1] },
            { id: 3, name: "Glue", rack_ids: [2] },
          ],
        },
      },
    ]);

  it("keeps both, telling their ids apart by kind", () => {
    expect(shop().payload.nodes.map((node) => node.id).sort()).toEqual(["box:1", "box:2", "box:3", "rack:1", "rack:2"]);
    expect(shop().stats.kindCounts).toEqual({ Rack: 2, Box: 3 });
  });

  it("names a list that is not a tree after its field, not contains", () => {
    // Two boxes list rack 1: the list points at a shared rack, it does not hold members.
    expect(linksOf(shop(), "rack_ids")).toEqual(["box:1>rack:1", "box:2>rack:1", "box:3>rack:2"]);
    expect(linksOf(shop(), "contains")).toEqual([]);
  });
});

describe("a Mapping is plain data (#140)", () => {
  const graphify = JSON.parse(
    readFileSync(new URL("../../fixtures/graphify-obsidian-library-linker.json", import.meta.url), "utf8"),
  ) as unknown;
  const throughJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  it.each([
    ["the Graphify sample", () => [{ name: "graph.json", json: graphify }]],
    ["a liaison graph", () => [files()[0]!]],
    ["a liaison graph with its metadata", files],
    ["a metadata file alone", () => [files()[1]!]],
  ])("reads %s the same after a trip through JSON", (_name, input) => {
    const mapping = inferMapping(input());
    expect(throughJson(mapping)).toEqual(mapping);
    expect(applyMapping(throughJson(mapping), input())).toEqual(parseGraphFiles(input()));
  });

  it("reads a single node-link file exactly as parseNodeLink does", () => {
    const mapping = inferMapping([{ name: "graph.json", json: graphify }]);
    expect(mapping.kinds).toEqual([]);
    expect(mapping.fields.format).toBe("node-link");
    expect(applyMapping(mapping, [{ name: "graph.json", json: graphify }])).toEqual(parseNodeLink(graphify));
  });

  it("says which files hold which kinds, what relates to what, and which field fills each role", () => {
    const mapping = inferMapping(files());
    expect(mapping.kinds).toEqual([
      {
        name: "Part",
        collections: [
          {
            file: 0,
            key: "nodes",
            id: { from: "field", field: "gltf_index" },
            links: { key: "edges", kindField: "contact_type" },
          },
          { file: 1, key: "parts", id: { from: "key" } },
        ],
      },
      { name: "Part group", collections: [{ file: 1, key: "partGroups", id: { from: "key" } }] },
    ]);
    expect(mapping.relations).toEqual([
      { kind: "Part group", field: "parts", target: "Part", name: "contains" },
      { kind: "Part group", field: "assemblies", target: "Part group", name: "contains" },
    ]);
    expect(mapping.containment).toEqual(["contains"]);
    expect(mapping.fields).toMatchObject({ id: "id", kind: "kind", label: "name", assembly: "name", position: "center" });
  });

  it("is version 2 and, inferred, holds no corrections", () => {
    for (const input of [files(), [files()[0]!], [{ name: "graph.json", json: graphify }]]) {
      const mapping = inferMapping(input);
      expect(mapping.version).toBe(2);
      expect(mapping.readings).toEqual({ kinds: [], relations: [] });
    }
  });

  it("still reads a v1 Mapping saved before readings", () => {
    const { readings: _readings, ...rest } = inferMapping(files());
    const v1: MappingV1 = { ...rest, version: 1 };
    expect(applyMapping(throughJson(v1), files())).toEqual(parseGraphFiles(files()));
    expect(applyMapping({ ...v1 }, files())).toEqual(parseGraphFiles(files()));
    expect(upgradeMapping(v1)).toEqual(inferMapping(files()));
  });

  it("keeps a Mapping with every reading set whole through JSON, and reads it the same", () => {
    const mapping: Mapping = {
      ...inferMapping(files()),
      readings: {
        kinds: [
          {
            kind: "Part",
            rename: "Component",
            roles: {
              part_name: "name",
              fastener_predicted_label: "group",
              center: "place",
              volume: "measure",
              gltfIndex: "id",
              solidIndex: "keep",
              degree: "hide",
            },
            cutAtCaret: false,
          },
          { kind: "Part group", roles: { name: "name" }, cutAtCaret: true },
        ],
        relations: [
          { relation: "contains", rename: "holds", meaning: "containment", flipped: true },
          { relation: "interference", meaning: "dependency" },
          { relation: "clearance", meaning: "similarity", flipped: false },
          { relation: "physical_contact", meaning: "unknown" },
        ],
        linkDirection: "meaningful",
        hiddenLinkFields: ["edge_id"],
      },
    };
    expect(throughJson(mapping)).toEqual(mapping);
    expect(applyMapping(throughJson(mapping), files())).toEqual(applyMapping(mapping, files()));
  });

  it("reads new files of the same shape with a Mapping saved from before", () => {
    const saved = throughJson(inferMapping(files()));
    const newer = files();
    const liaisonNodes = (newer[0]!.json as { nodes: Row[] }).nodes;
    liaisonNodes.push({ gltf_index: 7, part_name: "Bell_^Extras_Bike_Std", degree: 0 });
    const meta = newer[1]!.json as { parts: Record<string, Row>; partGroups: Record<string, Row> };
    meta.parts["7"] = { gltfIndex: 7, name: "Bell_^Extras_Bike_Std", center: [0, 2, 0], fastener: { predicted_label: "other" } };
    meta.partGroups["14"] = { gltfIndex: 14, name: "Extras^Bike_Std", parts: [7], assemblies: [] };
    (meta.partGroups["13"]!.assemblies as number[]).push(14);

    const result = applyMapping(saved, newer);
    expect(nodeById(result, "7")).toMatchObject({ label: "Bell", type: "Part" });
    expect(nodeById(result, "7").properties?.position).toEqual([0, 2, 0]);
    expect(linksOf(result, "contains")).toEqual(expect.arrayContaining(["14>7", "13>14"]));
  });
});
