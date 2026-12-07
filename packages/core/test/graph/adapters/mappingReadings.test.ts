// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  applyMapping,
  inferMapping,
  parseGraphFiles,
  type GraphFile,
  type Mapping,
  type MappingReadings,
} from "../../../src/graph/adapters/graphFiles";
import { mappingFieldRoles } from "../../../src/graph/adapters/mappingRoles";
import { parseNodeLink, type NodeLinkParseResult } from "../../../src/graph/adapters/nodeLink";

import { files, liaisonNodes, linksOf, metadataRecords, nodeById } from "./bikeFiles";

/**
 * A Mapping's readings are the corrections made to it (#158): renamed kinds and relations,
 * each kind's own field roles and cut, hidden fields, relation meanings and directions. Each
 * rule reads the made-up toy bike (`bikeFiles.ts`) with one correction.
 */

const withReadings = (readings: Partial<MappingReadings>, mapping: Mapping): Mapping => ({
  ...mapping,
  readings: { kinds: [], relations: [], ...readings },
});

/** Read the files with their inferred Mapping plus these corrections. */
const read = (readings: Partial<MappingReadings>, input: GraphFile[] = files()): NodeLinkParseResult =>
  applyMapping(withReadings(readings, inferMapping(input)), input);

const base = parseGraphFiles(files());

const kindOf = (result: NodeLinkParseResult, name: string) => {
  const kind = result.blueprint.kinds.find((entry) => entry.name === name);
  if (!kind) throw new Error(`no kind ${name}`);
  return kind;
};
const kindFields = (result: NodeLinkParseResult, kind: string) => kindOf(result, kind).fields.map((field) => field.name);
const kindRole = (result: NodeLinkParseResult, kind: string, field: string) =>
  kindOf(result, kind).fields.find((entry) => entry.name === field)?.role;
const datasetFields = (result: NodeLinkParseResult) => result.blueprint.fields.map((field) => field.name);
const datasetRole = (result: NodeLinkParseResult, field: string) =>
  result.blueprint.fields.find((entry) => entry.name === field)?.role;
const relationOf = (result: NodeLinkParseResult, name: string) =>
  result.blueprint.relations.find((relation) => relation.name === name);
const linkIds = (result: NodeLinkParseResult) => result.payload.links.map((link) => link.id).sort();

describe("applyMapping with readings", () => {
  it("1. names a renamed kind by its new name: node type, Blueprint kind and counts", () => {
    const result = read({ kinds: [{ kind: "Part", rename: "Component", roles: {} }] });
    expect(nodeById(result, "2").type).toBe("Component");
    expect(nodeById(result, "11").type).toBe("Part group");
    expect(result.stats.kindCounts).toEqual({ Component: 6, "Part group": 4 });
    expect(result.blueprint.kinds.map((kind) => kind.name)).toEqual(["Component", "Part group"]);
    expect(relationOf(result, "contains")?.pairs).toEqual([
      { from: "Part group", to: "Component", count: 6 },
      { from: "Part group", to: "Part group", count: 3 },
    ]);
    // A correction never changes a node's id, so the Scene's queries survive it.
    expect(result.payload.nodes.map((node) => node.id)).toEqual(base.payload.nodes.map((node) => node.id));
  });

  it("2. names a renamed relation by its new name: link type, Blueprint relation and counts", () => {
    const result = read({ relations: [{ relation: "interference", rename: "clashes with" }] });
    expect(linksOf(result, "clashes with")).toEqual(["1>2", "1>3"]);
    expect(linksOf(result, "interference")).toEqual([]);
    expect(result.stats.relationCounts).toEqual({ contains: 9, physical_contact: 2, "clashes with": 2, clearance: 1 });
    expect(result.blueprint.relations.map((relation) => relation.name)).toContain("clashes with");
    expect(result.blueprint.relations.map((relation) => relation.name)).not.toContain("interference");
    expect(linkIds(result)).toEqual(linkIds(base));
  });

  it("3. calls each kind by its own name field; an uncut Name is the label only", () => {
    const input = files();
    for (const node of liaisonNodes(input)) node.part_name = `Part ${String(node.gltf_index)}`;
    const result = read(
      { kinds: [{ kind: "Part", roles: { part_name: "name" } }, { kind: "Part group", roles: { name: "name" } }] },
      input,
    );
    expect(nodeById(result, "2").label).toBe("Part 2");
    expect(nodeById(result, "2").properties).not.toHaveProperty("part_name");
    expect(nodeById(result, "2").properties).not.toHaveProperty("assembly");
    expect(nodeById(result, "2").properties).toHaveProperty("name", "Bolt M5_^Bolts_Bike_Std");
    // The Blueprint still profiles it: it is what each Part is called, and Part's only Name.
    expect(kindRole(result, "Part", "part_name")).toBe("label");
    expect(kindOf(result, "Part").fields.filter((field) => field.role === "label").map((field) => field.name)).toEqual([
      "part_name",
    ]);
    expect(kindRole(result, "Part", "name")).toBe("other");
    expect(kindRole(result, "Part group", "name")).toBe("label");
    // Part group keeps its name, cut at ^ as before, so its raw name stays for hover.
    expect(nodeById(result, "11").label).toBe("Bolts");
    expect(nodeById(result, "11").properties).toHaveProperty("name", "Bolts^Bike_Std");
  });

  it("3. setting a Name on one kind leaves every other kind as it was", () => {
    const input = files();
    for (const node of liaisonNodes(input)) node.part_name = `Part ${String(node.gltf_index)}`;
    const result = read({ kinds: [{ kind: "Part", roles: { part_name: "name" } }] }, input);
    const before = parseGraphFiles(input);
    for (const id of ["10", "11", "12", "13"]) expect(nodeById(result, id)).toEqual(nodeById(before, id));
  });

  it("3. keeps a cut Name's raw field, so the full name is still there", () => {
    const result = read({ kinds: [{ kind: "Part", roles: { part_name: "name" } }] });
    expect(nodeById(result, "2").label).toBe("Bolt M5");
    expect(nodeById(result, "2").properties).toMatchObject({ part_name: "Bolt M5_^Bolts_Bike_Std", assembly: "Bolts" });
  });

  it("4. keeps a kind's names whole when it is not cut at ^", () => {
    const result = read({ kinds: [{ kind: "Part", roles: {}, cutAtCaret: false }] });
    expect(nodeById(result, "2").label).toBe("Bolt M5_^Bolts_Bike_Std");
    expect(nodeById(result, "2").properties).not.toHaveProperty("assembly");
    expect(nodeById(result, "11").label).toBe("Bolts");
    expect(nodeById(result, "11").properties?.assembly).toBeDefined();
    expect(nodeById(result, "11").properties?.assembly).toBe(nodeById(base, "11").properties?.assembly);
  });

  it("4. cuts a kind's names at ^ when told to, even where detection did not", () => {
    const input = files();
    const uncut = (name: unknown) => String(name).replace("^", "");
    // Only one name keeps its ^, so detection leaves every name whole.
    for (const node of liaisonNodes(input)) if (node.gltf_index !== 2) node.part_name = uncut(node.part_name);
    const meta = metadataRecords(input);
    for (const record of [...Object.values(meta.parts), ...Object.values(meta.partGroups)]) {
      if (record.gltfIndex !== 2) record.name = uncut(record.name);
    }
    const mapping = inferMapping(input);
    expect(mapping.fields.assembly).toBeNull();
    const result = applyMapping(withReadings({ kinds: [{ kind: "Part", roles: {}, cutAtCaret: true }] }, mapping), input);
    expect(nodeById(result, "2").label).toBe("Bolt M5");
    expect(nodeById(result, "2").properties).toHaveProperty("assembly", "Bolts_Bike_Std");
    expect(nodeById(result, "1").label).toBe("Fork_Bike(1)_Bike_Std");
    expect(nodeById(result, "11")).toEqual(nodeById(parseGraphFiles(input), "11"));
  });

  it("5. places a kind by the field the reading names", () => {
    const input = files();
    for (const record of Object.values(metadataRecords(input).partGroups)) {
      record.anchor = [Number(record.gltfIndex) + 0.5, 0, 0];
    }
    const result = read({ kinds: [{ kind: "Part group", roles: { anchor: "place" } }] }, input);
    expect(nodeById(result, "11").properties?.position).toEqual([11.5, 0, 0]);
    expect(nodeById(result, "11").properties).not.toHaveProperty("anchor");
    expect(nodeById(result, "2").properties?.position).toEqual([0, 1, 0.1]);
    expect(result.stats.positionedNodes).toBe(9);
    expect(kindRole(result, "Part group", "position")).toBe("position");
  });

  it("6. leaves hidden fields out of that kind's properties and Blueprint fields", () => {
    const result = read({
      kinds: [{ kind: "Part", roles: { volume: "hide", solidIndex: "hide", fastener_fastener_confidence: "hide" } }],
      hiddenLinkFields: ["edge_id"],
    });
    const part = nodeById(result, "2").properties;
    for (const field of ["volume", "solidIndex", "fastener_fastener_confidence"]) {
      expect(part).not.toHaveProperty(field);
      expect(kindFields(result, "Part")).not.toContain(field);
    }
    expect(part).toHaveProperty("fastener_predicted_label", "bolt");
    // Only Part has a volume, so the Dataset has none; Part group still has its solidIndex.
    expect(datasetFields(result)).not.toContain("volume");
    expect(datasetFields(result)).toContain("solidIndex");
    expect(nodeById(result, "11").properties).toHaveProperty("solidIndex", 4);
    expect(result.payload.links.some((link) => link.properties?.edge_id !== undefined)).toBe(false);
    expect(linksOf(result, "interference")).toEqual(["1>2", "1>3"]);
  });

  it.each([
    ["x,y", ["x", "y"]],
    ["x,y,z", ["x", "y", "z"]],
  ])("6. hides a Place read from %s: neither its fields nor a position are left", (place, axes) => {
    const at = (index: number) => Object.fromEntries(axes.map((axis, offset) => [axis, index + offset * 0.5]));
    const json = {
      nodes: [
        { id: "a", name: "A", type: "K", ...at(1) },
        { id: "b", name: "B", type: "K", ...at(2) },
      ],
      links: [{ source: "a", target: "b" }],
    };
    const input = [{ name: "k.json", json }];
    const mapping = inferMapping(input);
    expect(mapping.fields.position).toBe(place);
    // The panel lists the Place under the Mapping's name for it, so that is the key it writes.
    expect(mappingFieldRoles(mapping, parseNodeLink(json).blueprint).K?.[place]).toBe("place");
    const result = applyMapping(withReadings({ kinds: [{ kind: "K", roles: { [place]: "hide" } }] }, mapping), input);
    for (const field of [...axes, "position"]) {
      expect(nodeById(result, "a").properties).not.toHaveProperty(field);
      expect(kindFields(result, "K")).not.toContain(field);
      expect(datasetFields(result)).not.toContain(field);
    }
    expect(result.stats.positionedNodes).toBe(0);
  });

  it("6. leaves a field out of the Dataset when every kind that has it hides it", () => {
    const result = read({
      kinds: [
        { kind: "Part", roles: { solidIndex: "hide" } },
        { kind: "Part group", roles: { solidIndex: "hide" } },
      ],
    });
    expect(datasetFields(result)).not.toContain("solidIndex");
    expect(datasetFields(base)).toContain("solidIndex");
  });

  it("6. hides a node's id and kind fields from its properties, yet the Blueprint still profiles them", () => {
    const result = read({ kinds: [{ kind: "Part", roles: { id: "hide", kind: "hide" } }] });
    expect(nodeById(result, "2")).toMatchObject({ id: "2", type: "Part" });
    expect(nodeById(result, "2").properties).not.toHaveProperty("id");
    expect(nodeById(result, "2").properties).not.toHaveProperty("kind");
    expect(nodeById(result, "11").properties).toHaveProperty("kind", "Part group");
    expect(kindFields(result, "Part")).toEqual(expect.arrayContaining(["id", "kind"]));
    expect(kindRole(result, "Part", "id")).toBe("id");
  });

  it("keeps an empty value of a field the reading names", () => {
    const input = files();
    metadataRecords(input).parts["2"]!.volume = null;
    expect(nodeById(parseGraphFiles(input), "2").properties).not.toHaveProperty("volume");
    const result = read({ kinds: [{ kind: "Part", roles: { volume: "measure" } }] }, input);
    expect(nodeById(result, "2").properties).toHaveProperty("volume", null);
  });

  it("7. gives the Blueprint each role set, for that kind only", () => {
    expect(kindRole(base, "Part", "fastener_predicted_label")).toBe("other");
    const result = read({
      kinds: [{ kind: "Part", roles: { fastener_predicted_label: "group", volume: "keep", degree: "measure" } }],
    });
    expect(kindRole(result, "Part", "fastener_predicted_label")).toBe("category");
    expect(kindRole(result, "Part", "volume")).toBe("other");
    expect(kindRole(result, "Part", "degree")).toBe("number");
    expect(kindRole(base, "Part", "degree")).toBe("category");
    expect(kindRole(result, "Part group", "solidIndex")).toBe(kindRole(base, "Part group", "solidIndex"));
    expect(datasetRole(result, "fastener_predicted_label")).toBe(datasetRole(base, "fastener_predicted_label"));
  });

  it("8. gives each relation the meaning the reading sets", () => {
    const result = read({
      relations: [
        { relation: "interference", meaning: "containment" },
        { relation: "contains", meaning: "dependency" },
        { relation: "clearance", meaning: "similarity" },
      ],
    });
    expect(relationOf(base, "contains")?.character).toBe("containment");
    expect(relationOf(result, "contains")).toMatchObject({ character: "dependency", directed: true });
    expect(relationOf(result, "interference")).toMatchObject({ character: "containment", parentEnd: "source" });
    expect(relationOf(result, "clearance")).toMatchObject({ character: "similarity", directed: false });
  });

  it("9. reverses a flipped containment or dependency, and ignores a flip on any other meaning", () => {
    const result = read({
      relations: [
        { relation: "contains", flipped: true },
        { relation: "interference", meaning: "dependency", flipped: true },
        { relation: "clearance", meaning: "similarity", flipped: true },
        // The bike's contacts have no direction, so the data reads this one as a plain link.
        { relation: "physical_contact", flipped: true },
      ],
    });
    expect(linksOf(result, "contains")).toEqual(
      ["0>10", "1>10", "2>11", "3>11", "5>12", "6>12", "10>13", "11>13", "12>13"].sort(),
    );
    expect(relationOf(result, "contains")?.pairs).toEqual([
      { from: "Part", to: "Part group", count: 6 },
      { from: "Part group", to: "Part group", count: 3 },
    ]);
    expect(linksOf(result, "interference")).toEqual(["2>1", "3>1"]);
    expect(linksOf(result, "clearance")).toEqual(["5>6"]);
    expect(linksOf(result, "physical_contact")).toEqual(linksOf(base, "physical_contact"));
    expect(linkIds(result)).toEqual(linkIds(base));
  });

  it("10. reads the stored link order as the reading says", () => {
    expect(relationOf(base, "interference")?.character).toBe("unknown");
    const result = read({ linkDirection: "meaningful" });
    expect(relationOf(result, "interference")?.character).toBe("containment");
  });

  it("names nodes by their id when a kind's Name field is hidden", () => {
    const result = read({ kinds: [{ kind: "Part group", roles: { name: "hide" } }] });
    expect(nodeById(result, "11").label).toBe("11");
    expect(nodeById(result, "11").properties).not.toHaveProperty("name");
    expect(nodeById(result, "11").properties).not.toHaveProperty("assembly");
    expect(nodeById(result, "2").label).toBe("Bolt M5");
  });

  it("11. ignores readings for kinds and relations the files do not have", () => {
    const result = read({
      kinds: [{ kind: "Gear", rename: "Cog", roles: { teeth: "measure", name: "hide" }, cutAtCaret: true }],
      relations: [{ relation: "meshes with", rename: "turns", meaning: "containment", flipped: true }],
    });
    expect(result).toEqual(base);
  });
});

describe("Graphify's reading is a plain Mapping", () => {
  const fixture = (name: string): unknown =>
    JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8")) as unknown;
  const graphify = fixture("graphify-obsidian-library-linker.json");
  const mapping = fixture("graphify-mapping.json") as Mapping;
  const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

  it("reads the Graphify sample with the generic reader exactly as Graphify's own reader does", () => {
    expect(mapping.version).toBe(2);
    expect(mapping.fields.format).toBe("node-link");
    const result = applyMapping(mapping, [{ name: "graph.json", json: graphify }]);
    // The digests pinned in nodeLink.test.ts.
    expect(sha(result.payload)).toBe("d876398e2f59f63d673d0f41b8294b838eb86734def3f9a94c9caf7fb9e957b8");
    expect(sha(result.blueprint)).toBe("32ca195d8db49927174ac879b4faf82b25dc8978fcf75cd2b90708f27e8e3202");
    expect(result.stats).toMatchObject({ nodeCount: 393, linkCount: 515, clusterCount: 73 });
    expect(result.directed).toBe(false);
    expect(result.name).toBeNull();
  });

  it("takes renames, meanings, flips and hidden fields on top of Graphify's ready mapping", () => {
    const input = [{ name: "graph.json", json: graphify }];
    // Corrections on top of the ready mapping's own readings, as the panel makes them.
    const { readings } = mapping;
    const corrected: Mapping = {
      ...mapping,
      readings: {
        ...readings,
        kinds: readings.kinds.map((kind) =>
          kind.kind === "code" ? { ...kind, rename: "Code", roles: { ...kind.roles, community_name: "hide" } } : kind,
        ),
        relations: [
          ...readings.relations,
          { relation: "calls", rename: "invokes", flipped: true },
          { relation: "implements", meaning: "dependency" },
        ],
        hiddenLinkFields: [...(readings.hiddenLinkFields ?? []), "confidence"],
      },
    };
    const result = applyMapping(corrected, input);
    const before = applyMapping(mapping, input);
    const hub = "src_services_bibleepubimportservice_bibleepubimportservice";
    expect(nodeById(result, hub).type).toBe("Code");
    expect(nodeById(result, hub).properties).not.toHaveProperty("community_name");
    const code = result.blueprint.kinds.find((kind) => kind.name === "Code")!;
    expect(code.fields.map((field) => field.name)).not.toContain("community_name");
    // Each node is read by its id, so the Blueprint keeps it.
    expect(code.fields.map((field) => field.name)).toContain("id");
    expect(result.stats.relationCounts.invokes).toBe(before.stats.relationCounts.calls);
    const call = before.payload.links.find((link) => link.type === "calls")!;
    expect(result.payload.links.find((link) => link.id === call.id)).toMatchObject({
      source: call.target,
      target: call.source,
      type: "invokes",
    });
    expect(result.payload.links.some((link) => link.properties?.confidence !== undefined)).toBe(false);
    expect(result.blueprint.relations.find((relation) => relation.name === "implements")?.character).toBe("dependency");
  });
});
