/**
 * A Blueprint written as RDF, the RDF/XML reader's rules run backwards (`rdfXml.ts` reads a class as a
 * kind, an object property as a relation, a datatype property as a field):
 *
 * - a kind is an `owl:Class` with an `rdfs:label`; `kindHierarchy` is `rdfs:subClassOf`;
 * - a relation is an `owl:ObjectProperty` with an `rdfs:label` and a `semantra:character`
 *   (containment, dependency, similarity, unknown); `rdfs:domain` / `rdfs:range` are set only when
 *   every pair of the relation agrees on one kind at that end (RDF reads several domains as an
 *   intersection, so listing them would be wrong, and a union needs blank nodes); otherwise left out;
 * - a field is an `owl:DatatypeProperty` with an `xsd` range; its `rdfs:domain` is the kind when only
 *   one kind carries the field, else left out;
 * - what RDF has no word for is a `semantra:` annotation, written only when it carries something:
 *   `semantra:pair` ("<from kind IRI> <to kind IRI>") per pair when the pairs disagree on an end,
 *   `semantra:parentEnd "target"`, `semantra:fieldType` for a list or object field, and
 *   `semantra:carriedBy` per kind when several kinds carry a field (`rdfRead.ts` reads them back);
 * - a kind or relation with a `wikidataId` sits at `wd:Q…` / `wdt:P…`; the rest under a namespace made
 *   from the Dataset's name. Counts are not written. Nodes are not exported.
 *
 * Output order is fixed (sorted), so the same Blueprint always writes the same file.
 */

import type { Blueprint, FieldType } from "../blueprint/types";

import type { RdfResource, RdfTerm, RdfTriple } from "./rdfXml";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const WD = "http://www.wikidata.org/entity/";
const WDT = "http://www.wikidata.org/prop/direct/";
const SEMANTRA = "https://semantra.app/ns#";
const DATASET_BASE = "https://semantra.app/dataset/";

export interface RdfWriteOptions {
  /** The Dataset's name; the namespace of its own kinds, relations and fields is made from it. */
  datasetName: string;
}

const XSD_OF: Record<FieldType, string> = {
  string: `${XSD}string`,
  number: `${XSD}double`,
  boolean: `${XSD}boolean`,
  array: `${XSD}string`,
  object: `${XSD}string`,
};

/** A lone surrogate becomes U+FFFD, so `encodeURIComponent` cannot throw (`toWellFormed` is past this build's lib). */
const wellFormed = (value: string): string =>
  value.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");

/** A short stable hash (djb2, base 36) for a name with no letter or digit in it. */
const shortHash = (value: string): string => {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) hash = ((hash * 33) ^ value.charCodeAt(i)) >>> 0;
  return hash.toString(36);
};

const slug = (name: string): string => {
  const clean = wellFormed(name);
  const letters = clean.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return letters ? encodeURIComponent(letters) : `dataset-${shortHash(clean)}`;
};

const namespaceOf = (options: RdfWriteOptions): string => `${DATASET_BASE}${slug(options.datasetName)}#`;

const iri = (value: string): RdfResource => ({ kind: "iri", value });
const text = (value: string): RdfTerm => ({ kind: "literal", value });
const same = (values: readonly string[]): string | undefined =>
  values.length > 0 && values.every((value) => value === values[0]) ? values[0] : undefined;

const compare = (a: RdfTriple, b: RdfTriple): number => {
  const key = (triple: RdfTriple) =>
    [triple.subject.value, triple.predicate, triple.object.kind, triple.object.value, triple.object.kind === "literal" ? (triple.object.datatype ?? "") : ""].join("\u0000");
  const [x, y] = [key(a), key(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

/** The Blueprint as RDF statements, sorted and without duplicates. */
export const blueprintToRdf = (blueprint: Blueprint, options: RdfWriteOptions): RdfTriple[] => {
  const ns = namespaceOf(options);
  const local = (name: string) => `${ns}${encodeURIComponent(wellFormed(name))}`;
  const kindIri = new Map<string, string>();
  for (const kind of blueprint.kinds) kindIri.set(kind.name, kind.wikidataId ? `${WD}${kind.wikidataId}` : local(kind.name));
  const kindAt = (name: string) => kindIri.get(name) ?? local(name);
  // A field whose name is also a kind's or relation's would share its IRI (a datatype and an object
  // property at once, illegal in OWL 2 DL): only then does the field's local name get a suffix.
  const taken = new Set<string>(blueprint.kinds.filter((kind) => kind.name && !kind.wikidataId).map((kind) => local(kind.name)));
  for (const relation of blueprint.relations) if (relation.name && !relation.wikidataId) taken.add(local(relation.name));
  const fieldAt = (name: string) => {
    let candidate = local(name);
    for (let suffix = "_field"; taken.has(candidate); suffix += "_field") candidate = local(`${name}${suffix}`);
    return candidate;
  };

  const triples: RdfTriple[] = [];
  const add = (subject: string, predicate: string, object: RdfTerm) =>
    triples.push({ subject: iri(subject), predicate, object });

  for (const kind of blueprint.kinds) {
    if (!kind.name) continue;
    const at = kindAt(kind.name);
    add(at, `${RDF}type`, iri(`${OWL}Class`));
    add(at, `${RDFS}label`, text(kind.name));
  }
  for (const link of blueprint.kindHierarchy ?? []) {
    if (link.kind && link.parent) add(kindAt(link.kind), `${RDFS}subClassOf`, iri(kindAt(link.parent)));
  }

  for (const relation of blueprint.relations) {
    if (!relation.name) continue;
    const at = relation.wikidataId ? `${WDT}${relation.wikidataId}` : local(relation.name);
    add(at, `${RDF}type`, iri(`${OWL}ObjectProperty`));
    add(at, `${RDFS}label`, text(relation.name));
    add(at, `${SEMANTRA}character`, text(relation.character));
    const from = same(relation.pairs.map((pair) => pair.from));
    const to = same(relation.pairs.map((pair) => pair.to));
    if (from) add(at, `${RDFS}domain`, iri(kindAt(from)));
    if (to) add(at, `${RDFS}range`, iri(kindAt(to)));
    // Pairs that disagree on an end leave it out above, so each pair is kept as an annotation.
    if (!from || !to) for (const pair of relation.pairs) add(at, `${SEMANTRA}pair`, text(`${kindAt(pair.from)} ${kindAt(pair.to)}`));
    if (relation.character === "containment" && relation.parentEnd === "target") add(at, `${SEMANTRA}parentEnd`, text("target"));
  }

  const carriers = new Map<string, string[]>();
  for (const kind of blueprint.kinds)
    // Untyped nodes (kind "") have no class to be a domain.
    if (kind.name) for (const field of kind.fields) carriers.set(field.name, [...(carriers.get(field.name) ?? []), kind.name]);
  for (const field of blueprint.fields) {
    if (!field.name) continue;
    const at = fieldAt(field.name);
    add(at, `${RDF}type`, iri(`${OWL}DatatypeProperty`));
    add(at, `${RDFS}label`, text(field.name));
    add(at, `${RDFS}range`, iri(XSD_OF[field.type]));
    // xsd has no list or object: the type is kept as an annotation.
    if (field.type === "array" || field.type === "object") add(at, `${SEMANTRA}fieldType`, text(field.type));
    const owners = carriers.get(field.name) ?? [];
    if (owners.length === 1) add(at, `${RDFS}domain`, iri(kindAt(owners[0])));
    // Several domains would mean their intersection: several carriers are kept as annotations.
    if (owners.length > 1) for (const owner of owners) add(at, `${SEMANTRA}carriedBy`, iri(kindAt(owner)));
  }

  const seen = new Set<string>();
  return triples
    .sort(compare)
    .filter((triple) => {
      const key = JSON.stringify(triple);
      return seen.has(key) ? false : (seen.add(key), true);
    });
};

// ---------------------------------------------------------------------------------------------
// Turtle

const PREFIXES: Array<[string, string]> = [
  ["owl", OWL],
  ["rdf", RDF],
  ["rdfs", RDFS],
  ["semantra", SEMANTRA],
  ["wd", WD],
  ["wdt", WDT],
  ["xsd", XSD],
];

const turtleString = (value: string): string =>
  `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;

/** The Blueprint as Turtle, one block per subject. */
export const blueprintToTurtle = (blueprint: Blueprint, options: RdfWriteOptions): string => {
  const ns = namespaceOf(options);
  const prefixes = [...PREFIXES, ["ds", ns] as [string, string]].sort(([a], [b]) => (a < b ? -1 : 1));
  const name = (value: string): string => {
    for (const [prefix, base] of prefixes) {
      if (!value.startsWith(base)) continue;
      const rest = value.slice(base.length);
      if (/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(rest)) return `${prefix}:${rest}`;
    }
    return `<${value}>`;
  };
  const term = (object: RdfTerm): string =>
    object.kind === "literal" ? turtleString(object.value) : name(object.value);

  const lines = prefixes.map(([prefix, base]) => `@prefix ${prefix}: <${base}> .`);
  const triples = blueprintToRdf(blueprint, options);
  let subject = "";
  let predicate = "";
  triples.forEach((triple, index) => {
    const next = triples[index + 1];
    const last = !next || next.subject.value !== triple.subject.value;
    if (triple.subject.value !== subject) {
      subject = triple.subject.value;
      predicate = "";
      lines.push("", name(subject));
    }
    const verb = triple.predicate === `${RDF}type` ? "a" : name(triple.predicate);
    const sameVerb = predicate === triple.predicate;
    predicate = triple.predicate;
    const object = term(triple.object);
    const nextSameVerb = !last && next.predicate === triple.predicate;
    const end = nextSameVerb ? " ," : last ? " ." : " ;";
    lines.push(sameVerb ? `        ${object}${end}` : `    ${verb} ${object}${end}`);
  });
  return `${lines.join("\n")}\n`;
};

// ---------------------------------------------------------------------------------------------
// RDF/XML

/** XML 1.0 holds no control character but tab, line feed and carriage return, nor U+FFFE and U+FFFF. */
const isXmlUnit = (unit: number): boolean =>
  unit < 0x20 ? unit === 0x09 || unit === 0x0a || unit === 0x0d : unit < 0xfffe;

const withoutXmlForbidden = (value: string): string => {
  let kept = "";
  let from = 0;
  for (let at = 0; at < value.length; at += 1) {
    if (isXmlUnit(value.charCodeAt(at))) continue;
    kept += value.slice(from, at);
    from = at + 1;
  }
  return kept + value.slice(from);
};

const xml = (value: string): string =>
  withoutXmlForbidden(wellFormed(value))
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const XML_PREFIXES: Array<[string, string]> = [
  ["owl", OWL],
  ["rdf", RDF],
  ["rdfs", RDFS],
  ["semantra", SEMANTRA],
];

/** The Blueprint as RDF/XML, one `rdf:Description` per subject. */
export const blueprintToRdfXml = (blueprint: Blueprint, options: RdfWriteOptions): string => {
  const element = (predicate: string): string => {
    for (const [prefix, base] of XML_PREFIXES) {
      if (predicate.startsWith(base)) return `${prefix}:${predicate.slice(base.length)}`;
    }
    throw new Error(`no XML prefix for ${predicate}`);
  };
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<rdf:RDF${XML_PREFIXES.map(([prefix, base]) => `\n    xmlns:${prefix}="${xml(base)}"`).join("")}>`,
  ];
  const triples = blueprintToRdf(blueprint, options);
  let subject = "";
  for (const triple of triples) {
    if (triple.subject.value !== subject) {
      if (subject) lines.push("  </rdf:Description>");
      subject = triple.subject.value;
      lines.push(`  <rdf:Description rdf:about="${xml(subject)}">`);
    }
    const tag = element(triple.predicate);
    const { object } = triple;
    lines.push(
      object.kind === "literal"
        ? `    <${tag}>${xml(object.value)}</${tag}>`
        : `    <${tag} rdf:resource="${xml(object.value)}"/>`,
    );
  }
  if (subject) lines.push("  </rdf:Description>");
  lines.push("</rdf:RDF>");
  return `${lines.join("\n")}\n`;
};
