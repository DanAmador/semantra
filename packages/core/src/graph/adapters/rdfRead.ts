/**
 * RDF statements read back into a Blueprint: `rdfWrite.ts` run backwards.
 *
 * - an `owl:Class` (or `rdfs:Class`) is a kind, named by its `rdfs:label` (else the IRI's last
 *   segment); `rdfs:subClassOf` between kinds is `kindHierarchy`;
 * - an `owl:ObjectProperty` is a relation: its `semantra:character` (else `unknown`), its
 *   `semantra:parentEnd` for containment (else `source`), and its kind pairs from
 *   `semantra:pair` (written when the pairs disagree on an end), else from `rdfs:domain` and
 *   `rdfs:range` when both are kinds;
 * - an `owl:DatatypeProperty` is a field, typed by `semantra:fieldType` (else its `xsd` range), on
 *   the kinds its `rdfs:domain` and `semantra:carriedBy` name. Its name is its label, so the
 *   `_field` suffix the writer gives a field that clashes with a relation does not come back;
 * - a kind at `wd:Q…` and a relation at `wdt:P…` get that `wikidataId` back.
 *
 * Counts, `distinct` and `nullRate` are 0, and a field's role is `other`: they describe values,
 * which a file of classes does not hold.
 */

import type {
  Blueprint,
  BlueprintKind,
  BlueprintRelation,
  FieldProfile,
  FieldType,
  KindHierarchyLink,
  ParentEnd,
  RelationCharacter,
  RelationPair,
} from "../blueprint/types";

import { iriLocalName, type RdfTriple } from "./rdfXml";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const WD = "http://www.wikidata.org/entity/";
const WDT = "http://www.wikidata.org/prop/direct/";
const SEMANTRA = "https://semantra.app/ns#";

const TYPE = `${RDF}type`;
const CLASSES = new Set([`${OWL}Class`, `${RDFS}Class`]);
const CHARACTERS = new Set<RelationCharacter>(["containment", "dependency", "similarity", "unknown"]);
const FIELD_TYPES = new Set<FieldType>(["string", "number", "boolean", "array", "object"]);
const NUMBERS = new Set(
  ["double", "float", "decimal", "integer", "int", "long", "short", "byte", "nonNegativeInteger", "positiveInteger", "negativeInteger", "nonPositiveInteger", "unsignedInt", "unsignedLong", "unsignedShort", "unsignedByte"].map((name) => `${XSD}${name}`),
);
/** Namespaces whose types declare vocabulary (a class, a property, the ontology itself), not data. */
const SCHEMA_NAMESPACES = [RDF, RDFS, OWL];

interface Subject {
  types: Set<string>;
  /** Predicate to the IRIs and literals it points at, in file order. */
  values: Map<string, { iri?: string; literal?: string; lang?: string }[]>;
}

const subjectsOf = (triples: readonly RdfTriple[]): Map<string, Subject> => {
  const subjects = new Map<string, Subject>();
  for (const { subject, predicate, object } of triples) {
    if (subject.kind !== "iri") continue;
    let entry = subjects.get(subject.value);
    if (!entry) subjects.set(subject.value, (entry = { types: new Set(), values: new Map() }));
    if (predicate === TYPE && object.kind === "iri") entry.types.add(object.value);
    const list = entry.values.get(predicate) ?? [];
    if (object.kind === "iri") list.push({ iri: object.value });
    else if (object.kind === "literal") list.push({ literal: object.value, ...(object.lang ? { lang: object.lang } : {}) });
    entry.values.set(predicate, list);
  }
  return subjects;
};

const iris = (subject: Subject, predicate: string): string[] =>
  (subject.values.get(predicate) ?? []).flatMap((value) => (value.iri ? [value.iri] : []));
const literal = (subject: Subject, predicate: string): string | undefined =>
  (subject.values.get(predicate) ?? []).find((value) => value.literal !== undefined)?.literal;

/** Its `rdfs:label`: one without a language or in English first, else the first; else the IRI's last segment. */
const labelOf = (iri: string, subject: Subject): string => {
  const labels = (subject.values.get(`${RDFS}label`) ?? []).filter((value) => value.literal !== undefined);
  const best = labels.find((value) => !value.lang || value.lang.startsWith("en")) ?? labels[0];
  return best?.literal?.trim() || iriLocalName(iri);
};

const wikidataIdOf = (iri: string, base: string, pattern: RegExp): string | undefined => {
  if (!iri.startsWith(base)) return undefined;
  const id = iri.slice(base.length);
  return pattern.test(id) ? id : undefined;
};

const fieldTypeOf = (subject: Subject): FieldType => {
  const written = literal(subject, `${SEMANTRA}fieldType`) as FieldType | undefined;
  if (written && FIELD_TYPES.has(written)) return written;
  const range = iris(subject, `${RDFS}range`)[0];
  if (range === `${XSD}boolean`) return "boolean";
  return range && NUMBERS.has(range) ? "number" : "string";
};

/**
 * Whether the statements only declare a vocabulary: at least one class, and no named thing typed
 * outside RDF, RDFS and OWL (an instance of a class the file declares, an `owl:NamedIndividual`).
 */
export const rdfDeclaresOnly = (triples: readonly RdfTriple[]): boolean => {
  let classes = 0;
  for (const subject of subjectsOf(triples).values()) {
    const types = [...subject.types];
    if (types.some((type) => CLASSES.has(type))) classes += 1;
    const schema = types.length > 0 && types.every((type) => type !== `${OWL}NamedIndividual` && SCHEMA_NAMESPACES.some((ns) => type.startsWith(ns)));
    if (!schema) return false;
  }
  return classes > 0;
};

/** The Blueprint the statements declare, as this module's header reads them. */
export const rdfToBlueprint = (triples: readonly RdfTriple[]): Blueprint => {
  const subjects = subjectsOf(triples);
  const has = (subject: Subject, type: string) => subject.types.has(type);

  const kindName = new Map<string, string>();
  const kinds: BlueprintKind[] = [];
  for (const [iri, subject] of subjects) {
    if (![...subject.types].some((type) => CLASSES.has(type))) continue;
    const name = labelOf(iri, subject);
    kindName.set(iri, name);
    const wikidataId = wikidataIdOf(iri, WD, /^Q\d+$/);
    kinds.push({ name, ...(wikidataId ? { wikidataId } : {}), count: 0, fields: [] });
  }
  const kindAt = (iri: string): string | undefined => kindName.get(iri);

  const kindHierarchy: KindHierarchyLink[] = [];
  for (const [iri, subject] of subjects) {
    const kind = kindAt(iri);
    if (kind === undefined) continue;
    for (const parent of iris(subject, `${RDFS}subClassOf`)) {
      if (SCHEMA_NAMESPACES.some((ns) => parent.startsWith(ns))) continue;
      kindHierarchy.push({ kind, parent: kindAt(parent) ?? iriLocalName(parent) });
    }
  }

  const relations: BlueprintRelation[] = [];
  const taken = new Set<string>(kinds.map((kind) => kind.name));
  for (const [iri, subject] of subjects) {
    if (!has(subject, `${OWL}ObjectProperty`)) continue;
    const name = labelOf(iri, subject);
    taken.add(name);
    const written = literal(subject, `${SEMANTRA}character`) as RelationCharacter | undefined;
    const character: RelationCharacter = written && CHARACTERS.has(written) ? written : "unknown";
    const writtenPairs = (subject.values.get(`${SEMANTRA}pair`) ?? []).flatMap((value) => {
      const [from, to] = (value.literal ?? "").split(" ");
      const ends = from && to ? [kindAt(from), kindAt(to)] : [];
      return ends[0] !== undefined && ends[1] !== undefined ? [{ from: ends[0], to: ends[1], count: 0 }] : [];
    });
    const domain = kindAt(iris(subject, `${RDFS}domain`)[0] ?? "");
    const range = kindAt(iris(subject, `${RDFS}range`)[0] ?? "");
    // ponytail: a relation with only one end typed (a foreign file) gets no pair; its kinds stay unlinked.
    const pairs: RelationPair[] =
      writtenPairs.length > 0 ? writtenPairs : domain !== undefined && range !== undefined ? [{ from: domain, to: range, count: 0 }] : [];
    const wikidataId = wikidataIdOf(iri, WDT, /^P\d+$/);
    const base = { name, ...(wikidataId ? { wikidataId } : {}), count: 0, pairs };
    if (character === "containment") {
      const parentEnd: ParentEnd = literal(subject, `${SEMANTRA}parentEnd`) === "target" ? "target" : "source";
      relations.push({ ...base, character, parentEnd, directed: true });
    } else {
      relations.push({ ...base, character, directed: character === "dependency" });
    }
  }

  const fields: FieldProfile[] = [];
  for (const [iri, subject] of subjects) {
    if (!has(subject, `${OWL}DatatypeProperty`)) continue;
    let name = labelOf(iri, subject);
    // No label: the IRI's own name, less the suffix the writer adds when it clashes with a kind or relation.
    if (!subject.values.has(`${RDFS}label`)) {
      while (name.endsWith("_field") && taken.has(name.slice(0, -"_field".length))) name = name.slice(0, -"_field".length);
    }
    const field: FieldProfile = { name, type: fieldTypeOf(subject), distinct: 0, nullRate: 0, role: "other" };
    fields.push(field);
    const owners = new Set([...iris(subject, `${RDFS}domain`), ...iris(subject, `${SEMANTRA}carriedBy`)]);
    for (const owner of owners) kinds.find((kind) => kind.name === kindAt(owner))?.fields.push({ ...field });
  }

  return { kinds, relations, fields, ...(kindHierarchy.length > 0 ? { kindHierarchy } : {}) };
};
