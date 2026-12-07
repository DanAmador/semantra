// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseGraphFiles } from "../../../src/graph/adapters/graphFiles";
import { blueprintToRdf, blueprintToRdfXml, blueprintToTurtle } from "../../../src/graph/adapters/rdfWrite";
import { parseRdfXml, RdfParseError, readRdfXml, type RdfTriple } from "../../../src/graph/adapters/rdfXml";
import { isTurtleFileName, parseTurtle, readTurtle } from "../../../src/graph/adapters/turtle";
import type { Blueprint } from "../../../src/graph/blueprint/types";

import { files } from "./bikeFiles";

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

/** Statements as sortable strings, every part of each term kept. */
const key = (triples: readonly RdfTriple[]) => triples.map((triple) => JSON.stringify(triple)).sort();

describe("the bike ontology as Turtle", () => {
  it("reads into the same statements as its RDF/XML", () => {
    const turtle = parseTurtle(fixture("bike-ontology.ttl"));
    expect(turtle.length).toBeGreaterThan(30);
    expect(key(turtle)).toEqual(key(parseRdfXml(fixture("bike-ontology.rdf"))));
  });

  it("reads into the same graph as its RDF/XML", () => {
    const graph = readTurtle(fixture("bike-ontology.ttl"));
    const xml = readRdfXml(fixture("bike-ontology.rdf"));
    const byId = (nodes: Record<string, unknown>[]) => [...nodes].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    expect(byId(graph.nodes)).toEqual(byId(xml.nodes));
    expect(graph.links).toEqual(expect.arrayContaining(xml.links));
    expect(graph.links.length).toBe(xml.links.length);
  });
});

const bike = (): Blueprint => parseGraphFiles(files()).blueprint;
const wikidata: Blueprint = {
  kinds: [
    { name: "human", wikidataId: "Q5", count: 2, fields: [{ name: "birth", type: "string", distinct: 2, nullRate: 0, role: "other" }] },
    { name: "scholarly article", count: 3, fields: [] },
  ],
  relations: [
    { name: "author", wikidataId: "P50", count: 3, directed: true, character: "dependency", pairs: [{ from: "scholarly article", to: "human", count: 3 }] },
  ],
  fields: [{ name: "birth", type: "string", distinct: 2, nullRate: 0, role: "other" }],
  kindHierarchy: [],
};

describe.each([
  ["bike", bike(), "Toy Bike"],
  ["wikidata", wikidata, "Marie Curie"],
])("the %s Blueprint written as Turtle", (_name, blueprint, datasetName) => {
  it("reads back into the same statements as its RDF/XML, read by the RDF/XML reader", () => {
    const options = { datasetName };
    const turtle = parseTurtle(blueprintToTurtle(blueprint, options));
    expect(turtle.length).toBe(blueprintToRdf(blueprint, options).length);
    expect(key(turtle)).toEqual(key(parseRdfXml(blueprintToRdfXml(blueprint, options))));
  });
});

describe("parseTurtle", () => {
  const one = (text: string) => {
    const triples = parseTurtle(text);
    expect(triples).toHaveLength(1);
    return triples[0]!.object;
  };
  const ex = (local: string) => `http://ex.org/${local}`;

  it("reads @prefix, @base, PREFIX and BASE, relative IRIs and empty prefixes", () => {
    const triples = parseTurtle(`
      BASE <http://ex.org/dir/>
      @prefix : <http://ex.org/> .
      PrEfIx e: <sub/>
      <a> :p e:b .
      @base <http://other.org/> .
      <c> :p :.
    `);
    expect(triples.map((t) => [t.subject.value, t.predicate, t.object.value])).toEqual([
      ["http://ex.org/dir/a", ex("p"), "http://ex.org/dir/sub/b"],
      ["http://other.org/c", ex("p"), ex("")],
    ]);
  });

  it("reads a for rdf:type, and ; and , lists, with a trailing ;", () => {
    const triples = parseTurtle("@prefix : <http://ex.org/> . :s a :T ; :p :o1 , :o2 ;; :q :o3 ; .");
    expect(triples.map((t) => [t.predicate, t.object.value])).toEqual([
      [`${RDF}type`, ex("T")],
      [ex("p"), ex("o1")],
      [ex("p"), ex("o2")],
      [ex("q"), ex("o3")],
    ]);
  });

  it("reads blank nodes, named, nested and as a subject, without reusing a name the file gives", () => {
    const triples = parseTurtle(`@prefix : <http://ex.org/> .
      _:b1 :knows [ :name "Ann" ; :knows [] ] .
      [ :name "Bo" ] .
      [] :p :o .`);
    const fresh = triples.filter((t) => t.subject.kind === "blank" && t.subject.value !== "b1").map((t) => t.subject.value);
    expect(new Set(fresh).has("b1")).toBe(false);
    expect(triples).toHaveLength(5);
    expect(triples).toContainEqual({ subject: { kind: "blank", value: "b1" }, predicate: ex("knows"), object: { kind: "blank", value: "b2" } });
    expect(triples).toContainEqual({ subject: { kind: "blank", value: "b2" }, predicate: ex("knows"), object: { kind: "blank", value: "b3" } });
    expect(triples.some((t) => t.object.value === "Bo")).toBe(true);
  });

  it("links the subject to each item of a collection, and holds a nested one as rdf:_n", () => {
    const triples = parseTurtle(`@prefix : <http://ex.org/> . :s :list ( :a "b" ( :c ) ) ; :none () .`);
    expect(triples.map((t) => [t.subject.value, t.predicate, t.object.value])).toEqual([
      [ex("s"), ex("list"), ex("a")],
      [ex("s"), ex("list"), "b"],
      ["b1", `${RDF}_1`, ex("c")],
      [ex("s"), ex("list"), "b1"],
    ]);
  });

  it("reads literals with a language or a datatype, numbers and booleans", () => {
    expect(one('<s> <p> "chat"@fr-BE .')).toEqual({ kind: "literal", value: "chat", lang: "fr-BE" });
    expect(one('@prefix xsd: <http://www.w3.org/2001/XMLSchema#> . <s> <p> "2"^^xsd:int .')).toEqual({ kind: "literal", value: "2", datatype: `${XSD}int` });
    expect(one('<s> <p> "x"^^<http://ex.org/t> .')).toEqual({ kind: "literal", value: "x", datatype: ex("t") });
    expect(one("<s> <p> -12.")).toEqual({ kind: "literal", value: "-12", datatype: `${XSD}integer` });
    expect(one("<s> <p> +1.50 .")).toEqual({ kind: "literal", value: "+1.50", datatype: `${XSD}decimal` });
    expect(one("<s> <p> 1.5e3 .")).toEqual({ kind: "literal", value: "1.5e3", datatype: `${XSD}double` });
    expect(one("<s> <p> .5E-1.")).toEqual({ kind: "literal", value: ".5E-1", datatype: `${XSD}double` });
    expect(one("<s> <p> true .")).toEqual({ kind: "literal", value: "true", datatype: `${XSD}boolean` });
    expect(one("<s> <p> false.")).toEqual({ kind: "literal", value: "false", datatype: `${XSD}boolean` });
  });

  it("reads long strings, escapes and comments", () => {
    expect(one('<s> <p> """two\n"lines" ""ok""" .')).toMatchObject({ value: 'two\n"lines" ""ok' });
    expect(one('<s> <p> """"quoted\\"""" .')).toMatchObject({ value: '"quoted"' });
    expect(one("<s> <p> '''it's''' .")).toMatchObject({ value: "it's" });
    expect(one('<s> <p> "tab\\there \\"q\\" \\\\ \\u00e9 \\U0001F6B2" .')).toMatchObject({ value: 'tab\there "q" \\ é 🚲' });
    expect(one("<s> <p> <http://ex.org/caf\\u00E9> .")).toMatchObject({ value: "http://ex.org/café" });
    expect(one('@prefix : <http://ex.org/> . :s :p :a\\.b%20c . # done')).toMatchObject({ value: ex("a.b%20c") });
    expect(one("# head\n<s> # subject\n<p> # verb\n<o> . # end")).toMatchObject({ value: "o" });
    expect(one('<s> <p> "a # not a comment" .')).toMatchObject({ value: "a # not a comment" });
  });

  it("keeps a dot inside a name and leaves the last one to end the statement", () => {
    expect(one("@prefix : <http://ex.org/> . :s :p :a.b.")).toMatchObject({ value: ex("a.b") });
  });

  it("refuses a broken file with the line it breaks on", () => {
    expect(() => parseTurtle("<s> <p> <o>")).toThrow(RdfParseError);
    expect(() => parseTurtle("<s> <p> <o>")).toThrow(/^Line 1: expected "\." to end the statement/);
    expect(() => parseTurtle("\n\n<s> ex:p <o> .")).toThrow(/^Line 3: the prefix "ex:" is used but never declared/);
    expect(() => parseTurtle('<s> <p> "never\n closed" .')).toThrow(/^Line 1: a string in "…" can't span lines/);
    expect(() => parseTurtle('<s> <p> """open\n\n')).toThrow(/^Line 1: a string is never closed/);
    expect(() => parseTurtle("<s> <p> ( <a> \n")).toThrow(/^Line 2: a collection/);
    expect(() => parseTurtle('<s> <p> "\\q" .')).toThrow(/^Line 1: "\\q" is not a string escape/);
    expect(() => parseTurtle('<?xml version="1.0"?>')).toThrow(/^Line 1: an IRI can't hold/);
  });
});

describe("readTurtle", () => {
  it("is a node-link graph, read as the RDF/XML one is", () => {
    const graph = readTurtle('@prefix : <http://ex.org/> . :ann a :Person ; :name "Ann" ; :knows :bo .');
    expect(graph.nodes).toContainEqual({ id: "http://ex.org/ann", type: "Person", name: "Ann", label: "ann" });
    expect(graph.links).toEqual([{ source: "http://ex.org/ann", target: "http://ex.org/bo", relation: "knows" }]);
  });

  it("refuses a file without statements", () => {
    expect(() => readTurtle("@prefix : <http://ex.org/> . # nothing")).toThrow(/no RDF statements/);
  });

  it("takes .ttl file names", () => {
    expect(isTurtleFileName("bike.TTL ")).toBe(true);
    expect(isTurtleFileName("bike.rdf")).toBe(false);
  });
});
