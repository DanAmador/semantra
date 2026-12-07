// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseRdfXml, RdfParseError, readRdfXml } from "../../../src/graph/adapters/rdfXml";
import { readGraphFiles } from "../../../src/graph/adapters/readyMappings";

const BIKE = readFileSync(new URL("../../fixtures/bike-ontology.rdf", import.meta.url), "utf8");
const at = (local: string) => `http://example.org/bike#${local}`;

describe("parseRdfXml", () => {
  const triples = parseRdfXml(BIKE);
  const objectsOf = (subject: string, predicate: string) =>
    triples
      .filter((triple) => triple.subject.value === subject && triple.predicate.endsWith(predicate))
      .map((triple) => triple.object.value);

  it("reads typed node elements, rdf:ID against xml:base, and DOCTYPE entities", () => {
    expect(objectsOf(at("Wheel"), "#type")).toEqual(["http://www.w3.org/2002/07/owl#Class"]);
    expect(objectsOf(at("Frame"), "subClassOf")).toEqual([at("Part")]);
    expect(objectsOf(at("Wheel"), "subClassOf")).toEqual([at("Part")]);
  });

  it("reads nested nodes, rdf:resource, rdf:nodeID and property attributes", () => {
    expect(objectsOf(at("roadBike"), "hasPart")).toEqual([at("frame1"), at("frontWheel"), "rear"]);
    expect(objectsOf("rear", "weightGrams")).toEqual(["910"]);
    expect(objectsOf(at("roadBike"), "label")).toEqual(["Road bike"]);
  });

  it("reads literals with their datatype, language, CDATA and escapes", () => {
    const weight = triples.find((triple) => triple.subject.value === at("frame1") && triple.predicate.endsWith("weightGrams"));
    expect(weight?.object).toEqual({ kind: "literal", value: "950", datatype: "http://www.w3.org/2001/XMLSchema#integer" });
    expect(objectsOf(at("frontWheel"), "label")).toEqual(["Front wheel <700c>"]);
    const supplier = objectsOf(at("roadBike"), "supplier")[0]!;
    expect(objectsOf(supplier, "label")).toEqual(["Acme & Sons"]);
  });

  it("numbers rdf:li items", () => {
    const seq = objectsOf(at("roadBike"), "colours")[0]!;
    expect(objectsOf(seq, "#_1")).toEqual(["red"]);
    expect(objectsOf(seq, "#_2")).toEqual(["black"]);
  });

  it("refuses broken XML with a reason", () => {
    expect(() => parseRdfXml("<rdf:RDF xmlns:rdf='x'><a></rdf:RDF>")).toThrow(RdfParseError);
    expect(() => parseRdfXml("<rdf:RDF><x:y/></rdf:RDF>")).toThrow(/prefix/);
  });
});

describe("readRdfXml", () => {
  const graph = readRdfXml(BIKE);
  const node = (id: string) => graph.nodes.find((candidate) => candidate.id === id);

  it("makes a node per resource, labelled, typed and with its literal fields", () => {
    expect(node(at("Part"))).toMatchObject({ type: "Class", label: "Part" });
    expect(node(at("frame1"))).toMatchObject({ type: "Frame", label: "Carbon frame", weightGrams: "950" });
    expect(node("_:rear")).toMatchObject({ type: "Wheel", label: "Rear wheel" });
    expect(node(at("hasPart"))).toMatchObject({ type: "ObjectProperty", label: "hasPart" });
  });

  it("makes a link per statement about a resource, named for its predicate", () => {
    expect(graph.links).toContainEqual({ source: at("roadBike"), target: at("frame1"), relation: "hasPart" });
    expect(graph.links).toContainEqual({ source: at("Wheel"), target: at("Part"), relation: "subClassOf" });
  });

  it("is read as a graph of kinds and relations, as a dropped file is", () => {
    const read = readGraphFiles([{ name: "bike-ontology.rdf", json: graph }]);
    const nodes = read.result.payload.nodes;
    expect(nodes.length).toBe(graph.nodes.length);
    expect(read.result.payload.links.length).toBe(graph.links.length);
    const kinds = new Set(nodes.map((each) => each.type));
    expect([...kinds]).toEqual(expect.arrayContaining(["Class", "Wheel", "Frame"]));
  });

  it("refuses a file without statements", () => {
    expect(() => readRdfXml("<rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'/>")).toThrow(/no RDF statements/);
  });
});
