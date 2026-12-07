// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
import { describe, expect, it } from "vitest";

import { parseGraphFiles } from "../../../src/graph/adapters/graphFiles";
import { blueprintToRdf, blueprintToRdfXml, blueprintToTurtle } from "../../../src/graph/adapters/rdfWrite";
import { parseRdfXml, type RdfTriple } from "../../../src/graph/adapters/rdfXml";
import type { Blueprint } from "../../../src/graph/blueprint/types";
import { files } from "./bikeFiles";

const bike = (): Blueprint => parseGraphFiles(files()).blueprint;

const wikidata: Blueprint = {
  kinds: [
    { name: "human", wikidataId: "Q5", count: 2, fields: [{ name: "birth", type: "string", distinct: 2, nullRate: 0, role: "other" }] },
    { name: "scholarly article", count: 3, fields: [] },
    { name: "written work", count: 1, fields: [] },
  ],
  relations: [
    { name: "author", wikidataId: "P50", count: 3, directed: true, character: "dependency", pairs: [{ from: "scholarly article", to: "human", count: 3 }] },
    { name: "mixed", count: 2, directed: true, character: "unknown", pairs: [{ from: "human", to: "human", count: 1 }, { from: "human", to: "written work", count: 1 }] },
  ],
  fields: [{ name: "birth", type: "string", distinct: 2, nullRate: 0, role: "other" }],
  kindHierarchy: [{ kind: "scholarly article", parent: "written work" }],
};

const key = (triples: readonly RdfTriple[]) => triples.map((t) => JSON.stringify([t.subject, t.predicate, t.object.kind, t.object.value, (t.object as { datatype?: string }).datatype ?? ""])).sort();

describe("blueprintToRdf", () => {
  const triples = blueprintToRdf(wikidata, { datasetName: "Marie Curie" });
  const ns = "https://semantra.app/dataset/marie-curie#";
  const has = (s: string, p: string, o: string) =>
    triples.some((t) => t.subject.value === s && t.predicate.endsWith(p) && t.object.value === o);

  it("uses Wikidata addresses for ids and the Dataset's namespace for the rest", () => {
    expect(has("http://www.wikidata.org/entity/Q5", "#type", "http://www.w3.org/2002/07/owl#Class")).toBe(true);
    expect(has("http://www.wikidata.org/prop/direct/P50", "#type", "http://www.w3.org/2002/07/owl#ObjectProperty")).toBe(true);
    expect(has("http://www.wikidata.org/prop/direct/P50", "#domain", `${ns}scholarly%20article`)).toBe(true);
    expect(has("http://www.wikidata.org/prop/direct/P50", "#range", "http://www.wikidata.org/entity/Q5")).toBe(true);
    expect(has(`${ns}scholarly%20article`, "#subClassOf", `${ns}written%20work`)).toBe(true);
    expect(has("http://www.wikidata.org/prop/direct/P50", "character", "dependency")).toBe(true);
  });

  it("types a field and sets its domain only when one kind carries it", () => {
    expect(has(`${ns}birth`, "#range", "http://www.w3.org/2001/XMLSchema#string")).toBe(true);
    expect(has(`${ns}birth`, "#domain", "http://www.wikidata.org/entity/Q5")).toBe(true);
  });

  it("leaves domain out when a relation's pairs disagree, and writes no counts", () => {
    expect(has(`${ns}mixed`, "#domain", "http://www.wikidata.org/entity/Q5")).toBe(true);
    expect(triples.some((t) => t.subject.value === `${ns}mixed` && t.predicate.endsWith("#range"))).toBe(false);
    expect(triples.some((t) => /count/i.test(t.predicate))).toBe(false);
  });
});

describe.each([
  ["bike", bike(), "Toy Bike"],
  ["wikidata", wikidata, "Marie Curie"],
])("%s Blueprint", (_name, blueprint, datasetName) => {
  const options = { datasetName };
  it("writes RDF/XML that the reader parses back into the same statements", () => {
    const triples = blueprintToRdf(blueprint, options);
    expect(triples.length).toBeGreaterThan(0);
    expect(key(parseRdfXml(blueprintToRdfXml(blueprint, options)))).toEqual(key(triples));
  });
  it("writes Turtle with one statement per triple, the same on every run", () => {
    const turtle = blueprintToTurtle(blueprint, options);
    expect(blueprintToTurtle(structuredClone(blueprint), options)).toBe(turtle);
    expect(blueprintToRdfXml(structuredClone(blueprint), options)).toBe(blueprintToRdfXml(blueprint, options));
    expect(turtle).toContain("a owl:Class");
    const body = turtle.split("\n").filter((line) => line && !line.startsWith("@prefix"));
    const statements = body.filter((line) => line.startsWith(" ")).length;
    expect(statements).toBe(blueprintToRdf(blueprint, options).length);
  });
});

describe("Turtle for the Wikidata Blueprint", () => {
  it("uses wd: and wdt: names", () => {
    const turtle = blueprintToTurtle(wikidata, { datasetName: "Marie Curie" });
    expect(turtle).toContain("wd:Q5\n    a owl:Class ;");
    expect(turtle).toContain("wdt:P50\n");
    expect(turtle).toContain('semantra:character "dependency"');
  });
});

describe("blueprintToRdf, names a reasoner or XML parser would refuse", () => {
  const field = (name: string) => ({ name, type: "string" as const, distinct: 1, nullRate: 0, role: "other" as const });
  const base = (over: Partial<Blueprint>): Blueprint => ({ kinds: [], relations: [], fields: [], ...over });
  const ns = "https://semantra.app/dataset/d#";

  it("a field and a relation of one name get two IRIs; no clash, no suffix", () => {
    const blueprint = base({
      kinds: [{ name: "Part", count: 1, fields: [field("blocked_by"), field("mass")] }],
      relations: [{ name: "blocked_by", count: 1, directed: true, character: "dependency", pairs: [{ from: "Part", to: "Part", count: 1 }] }],
      fields: [field("blocked_by"), field("mass")],
    });
    const triples = blueprintToRdf(blueprint, { datasetName: "d" });
    const typeOf = (s: string) => triples.filter((t) => t.subject.value === s && t.predicate.endsWith("#type")).map((t) => t.object.value);
    expect(typeOf(`${ns}blocked_by`)).toEqual(["http://www.w3.org/2002/07/owl#ObjectProperty"]);
    expect(typeOf(`${ns}blocked_by_field`)).toEqual(["http://www.w3.org/2002/07/owl#DatatypeProperty"]);
    expect(typeOf(`${ns}mass`)).toEqual(["http://www.w3.org/2002/07/owl#DatatypeProperty"]);
  });

  it("untyped nodes are no domain", () => {
    const blueprint = base({
      kinds: [{ name: "", count: 1, fields: [field("note")] }],
      fields: [field("note")],
    });
    const triples = blueprintToRdf(blueprint, { datasetName: "d" });
    expect(triples.some((t) => t.predicate.endsWith("#domain"))).toBe(false);
  });

  it("RDF/XML drops characters XML 1.0 forbids", () => {
    const out = blueprintToRdfXml(base({ kinds: [{ name: "a\u000Bb\uFFFEc", count: 1, fields: [] }] }), { datasetName: "d" });
    expect(out).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
    expect(out).toContain("<rdfs:label>abc</rdfs:label>");
  });

  it("a lone surrogate in a name does not throw", () => {
    const blueprint = base({ kinds: [{ name: "x\uD800y", count: 1, fields: [] }] });
    expect(() => blueprintToTurtle(blueprint, { datasetName: "n\uDC00" })).not.toThrow();
    expect(() => blueprintToRdfXml(blueprint, { datasetName: "n" })).not.toThrow();
  });

  it("the namespace keeps letters of any script; a name with none gets its own hash", () => {
    const at = (datasetName: string) => blueprintToTurtle(base({}), { datasetName }).match(/@prefix ds: <([^>]*)>/)![1]!;
    expect(at("Données 2")).toBe(`https://semantra.app/dataset/${encodeURIComponent("données-2")}#`);
    expect(at("東京")).toBe(`https://semantra.app/dataset/${encodeURIComponent("東京")}#`);
    expect(at("!!!")).toMatch(/dataset\/dataset-[0-9a-z]+#$/);
    expect(at("!!!")).toBe(at("!!!"));
    expect(at("!!!")).not.toBe(at("???"));
  });
});
