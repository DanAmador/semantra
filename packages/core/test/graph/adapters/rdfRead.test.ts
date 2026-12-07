// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseGraphFiles } from "../../../src/graph/adapters/graphFiles";
import { rdfDeclaresOnly, rdfToBlueprint } from "../../../src/graph/adapters/rdfRead";
import { blueprintToRdfXml, blueprintToTurtle } from "../../../src/graph/adapters/rdfWrite";
import { parseRdfXml } from "../../../src/graph/adapters/rdfXml";
import { parseTurtle } from "../../../src/graph/adapters/turtle";
import type { Blueprint } from "../../../src/graph/blueprint/types";

import { files } from "./bikeFiles";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)), "utf8");

const bike = (): Blueprint => parseGraphFiles(files()).blueprint;

/** The Marie Curie Scene's Blueprint, as `sceneBlueprint.ts` gives it after two expands. */
const marieCurie: Blueprint = {
  kinds: [
    { name: "human", wikidataId: "Q5", count: 2, fields: [] },
    { name: "city", wikidataId: "Q515", count: 2, fields: [] },
    { name: "university", wikidataId: "Q3918", count: 1, fields: [] },
  ],
  relations: [
    { name: "educated at", wikidataId: "P69", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "university", count: 2 }] },
    { name: "place of birth", wikidataId: "P19", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "city", count: 2 }] },
    { name: "spouse", wikidataId: "P26", count: 1, directed: false, character: "unknown", pairs: [{ from: "human", to: "human", count: 1 }] },
    // Two kinds at one end: written as pairs, not a domain.
    { name: "residence", wikidataId: "P551", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "city", count: 1 }, { from: "university", to: "city", count: 1 }] },
  ],
  fields: [],
  kindHierarchy: [{ kind: "university", parent: "city" }],
};

/** What a Blueprint says, counts, order and field roles left out (they describe values). */
const shape = (blueprint: Blueprint) => ({
  kinds: blueprint.kinds
    .filter((kind) => kind.name)
    .map((kind) => ({ name: kind.name, wikidataId: kind.wikidataId, fields: kind.fields.map((field) => field.name).sort() }))
    .sort((a, b) => (a.name < b.name ? -1 : 1)),
  relations: blueprint.relations
    .map(({ name, wikidataId, character, directed, ...rest }) => ({
      name,
      wikidataId,
      character,
      directed,
      parentEnd: "parentEnd" in rest ? rest.parentEnd : undefined,
      pairs: rest.pairs.map((pair) => `${pair.from} → ${pair.to}`).sort(),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1)),
  fields: blueprint.fields.map((field) => ({ name: field.name, type: field.type })).sort((a, b) => (a.name < b.name ? -1 : 1)),
  kindHierarchy: [...(blueprint.kindHierarchy ?? [])].sort((a, b) => (a.kind + a.parent < b.kind + b.parent ? -1 : 1)),
});

describe.each([
  ["bike", bike(), "Toy Bike"],
  ["Marie Curie", marieCurie, "Wikidata"],
])("the %s Blueprint, written and read back", (_name, blueprint, datasetName) => {
  it("from Turtle is the same Blueprint", () => {
    const triples = parseTurtle(blueprintToTurtle(blueprint, { datasetName }));
    expect(rdfDeclaresOnly(triples)).toBe(true);
    expect(shape(rdfToBlueprint(triples))).toEqual(shape(blueprint));
  });
  it("from RDF/XML is the same Blueprint", () => {
    const triples = parseRdfXml(blueprintToRdfXml(blueprint, { datasetName }));
    expect(rdfDeclaresOnly(triples)).toBe(true);
    expect(shape(rdfToBlueprint(triples))).toEqual(shape(blueprint));
  });
});

describe("rdfToBlueprint", () => {
  it("gives a field that clashes with a relation its own name back, not the _field address", () => {
    const field = { name: "blocked_by", type: "array" as const, distinct: 1, nullRate: 0, role: "other" as const };
    const blueprint: Blueprint = {
      kinds: [{ name: "Part", count: 1, fields: [field] }],
      relations: [{ name: "blocked_by", count: 1, directed: true, character: "containment", parentEnd: "target", pairs: [{ from: "Part", to: "Part", count: 1 }] }],
      fields: [field],
    };
    const turtle = blueprintToTurtle(blueprint, { datasetName: "d" });
    expect(turtle).toContain("ds:blocked_by_field");
    const read = rdfToBlueprint(parseTurtle(turtle));
    expect(read.fields).toEqual([{ ...field, distinct: 0 }]);
    expect(read.relations[0]).toMatchObject({ name: "blocked_by", character: "containment", parentEnd: "target" });
  });

  it("reads a foreign ontology's classes, labels, hierarchy and typed ends", () => {
    const read = rdfToBlueprint(parseTurtle(fixture("bike-ontology.ttl")));
    expect(read.kinds.map((kind) => kind.name).sort()).toEqual(["Assembly", "Frame", "Part", "Wheel"]);
    expect(read.kindHierarchy).toEqual(expect.arrayContaining([{ kind: "Wheel", parent: "Part" }, { kind: "Frame", parent: "Part" }]));
    expect(read.relations).toEqual([{ name: "hasPart", count: 0, character: "unknown", directed: false, pairs: [{ from: "Assembly", to: "Part", count: 0 }] }]);
    expect(read.fields).toEqual([{ name: "weightGrams", type: "number", distinct: 0, nullRate: 0, role: "other" }]);
  });
});

describe("rdfDeclaresOnly", () => {
  it("is false for a file with instances (the bike ontology's road bike)", () => {
    expect(rdfDeclaresOnly(parseTurtle(fixture("bike-ontology.ttl")))).toBe(false);
    expect(rdfDeclaresOnly(parseRdfXml(fixture("bike-ontology.rdf")))).toBe(false);
  });
  it("is false with no class", () => {
    expect(rdfDeclaresOnly(parseTurtle("<http://x/p> a <http://www.w3.org/2002/07/owl#ObjectProperty> ."))).toBe(false);
  });
});
