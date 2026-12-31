import { LEAN_HIDDEN_PROPERTIES, type OntologyDatatypeProperty } from "@semantra/core";

import type { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { NODE_SIZE_SHARE_PROPERTY } from "@/entities/query/lib/importedConnector/nodeSizes";
import { humanizePredicate, type Triple, type TripleNodeRef } from "@/entities/query/lib/tripleView";
import { getHost } from "@/shared/host/currentHost";

/**
 * Turns a node's data properties into the canonical `Triple[]` consumed by
 * `<TriplesTable>`, with the ontology overlay applied (human `rdfs:label` as
 * predicate, `rdfs:range` as the datatype badge). Lives here rather than in
 * `tripleView.ts` because it needs the ontology schema store, keeping the
 * triple model React-free and ontology-agnostic.
 */

type OntologyClasses = ReturnType<typeof useOntologySchemaStore.getState>["classes"];
type OntologyDatatypeProperties =
  ReturnType<typeof useOntologySchemaStore.getState>["datatypeProperties"];

export interface OntologySchemaSlice {
  classes: OntologyClasses;
  datatypeProperties: OntologyDatatypeProperties;
}

interface LabeledResource {
  id?: string;
  uri?: string;
  "rdfs:label"?: OntologyDatatypeProperty["rdfs:label"] | string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const labelFromUri = (value?: string) => {
  if (!value) return "";
  const trimmed = value.replace(/[#/]+$/, "");
  const parts = trimmed.split(/[#/:]/).filter(Boolean);
  return parts[parts.length - 1] ?? value;
};

const propertyLabel = (property?: LabeledResource, fallback = "Property") => {
  const label = property?.["rdfs:label"];
  if (Array.isArray(label)) return label[0]?.value || fallback;
  if (typeof label === "string") return label || fallback;
  return property?.id || labelFromUri(property?.uri) || fallback;
};

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "Not extracted";
  if (Array.isArray(value)) return value.map((item) => formatValue(item)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

/** A vault file's times come as milliseconds (`noteNode`); in a host pane they read as a date. */
const FILE_TIMES = new Set(["modified", "created"]);

const formatProperty = (name: string, value: unknown, inHostPane: boolean): string =>
  typeof value === "number" && FILE_TIMES.has(name) && inHostPane
    ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : formatValue(value);

const datatypeLabel = (range?: string) => {
  const label = labelFromUri(range);
  return label || "value";
};

const findDefinition = (
  name: string,
  nodeType: string | undefined,
  classes: OntologyClasses,
  datatypeProperties: OntologyDatatypeProperties,
): OntologyDatatypeProperty | undefined => {
  const normalizedName = name.toLowerCase();
  const normalizedNodeType = nodeType?.toLowerCase();
  const classMatchesType = (cls: OntologyClasses[string]) => {
    if (!normalizedNodeType) return false;
    return [cls.id, cls.uri, labelFromUri(cls.uri), propertyLabel(cls, "")]
      .filter(Boolean)
      .some((candidate) => String(candidate).toLowerCase() === normalizedNodeType);
  };

  const candidates = Object.values(datatypeProperties).filter((property) => {
    const tokens = [
      property.id,
      property.uri,
      labelFromUri(property.uri),
      propertyLabel(property, ""),
    ].map((candidate) => String(candidate).toLowerCase());

    return tokens.includes(normalizedName);
  });

  const nodeClass = Object.values(classes).find(classMatchesType);
  if (!nodeClass) return candidates[0];

  return (
    candidates.find(
      (property) =>
        property["rdfs:domain"] === nodeClass.uri || property["rdfs:domain"] === nodeClass.id,
    ) ?? candidates[0]
  );
};

interface DataPropertyEntry {
  name: string;
  value: unknown;
  definition?: OntologyDatatypeProperty;
}

export interface NodeDetailRow {
  id: string;
  key: string;
  name: string;
  value: string;
}

export interface NodeDetailFields {
  properties: NodeDetailRow[];
  ids: NodeDetailRow[];
}

/** Container or dedicated-UI fields never listed as raw property or id rows. */
const OMITTED_PROPERTIES = new Set<string>([
  "extractedAttributes",
  // A Lean node's Wikidata id, docs page and statements: its actions and list show them (#280).
  ...LEAN_HIDDEN_PROPERTIES,
]);

/** Internal bookkeeping and identifier fields that belong in the closed Ids section at the foot. */
const INTERNAL_AND_ID_PROPERTIES = new Set<string>([
  "id",
  "sourceId",
  IMPORTED_DATASET_PROPERTY,
  "externalId",
  "wikidataId",
  "wikidataUrl",
  "instanceOfIds",
  "provenanceRunIds",
  NODE_SIZE_SHARE_PROPERTY,
]);

/** Matches camelCase `*Id`/`*Ids` and snake/kebab `*_id`/`*_ids` without catching words like `valid` or `solid`. */
const ID_KEY_RE = /(?:[a-z\d]Ids?$|(?:^|[_-])ids?$)/;

export const isIdOrInternalProperty = (name: string): boolean =>
  INTERNAL_AND_ID_PROPERTIES.has(name) || ID_KEY_RE.test(name);

const isPresentValue = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

/**
 * User-facing data properties for a node: prefer `properties.extractedAttributes`
 * when present, else top-level `properties` minus internal/id and omitted keys. Each
 * entry is enriched with its resolved ontology definition.
 */
const getExtractedDataProperties = (
  attributes: Record<string, unknown>,
  nodeType: string | undefined,
  classes: OntologyClasses,
  datatypeProperties: OntologyDatatypeProperties,
): DataPropertyEntry[] => {
  const properties = isRecord(attributes.properties) ? attributes.properties : {};
  const extractedAttributes = isRecord(properties.extractedAttributes)
    ? properties.extractedAttributes
    : {};

  const entries = Object.entries(extractedAttributes);
  if (entries.length === 0) {
    return Object.entries(properties)
      .filter(([name, value]) => !OMITTED_PROPERTIES.has(name) && !isIdOrInternalProperty(name) && isPresentValue(value))
      .map(([name, value]) => ({
        name,
        value,
        definition: findDefinition(name, nodeType, classes, datatypeProperties),
      }));
  }

  return entries
    .filter(([name]) => !OMITTED_PROPERTIES.has(name) && !isIdOrInternalProperty(name))
    .map(([name, value]) => ({
      name,
      value,
      definition: findDefinition(name, nodeType, classes, datatypeProperties),
    }));
};

/**
 * Split a node's fields into plain user-facing `properties` rows and app-kept / identifier `ids`
 * rows for the closed `Ids` section at the foot of the Inspector (ui-audit 367).
 */
export const buildNodeDetailFields = (
  nodeId: string,
  attributes: Record<string, unknown>,
  nodeType: string | undefined,
  schema: OntologySchemaSlice,
): NodeDetailFields => {
  const inHostPane = getHost().preferredLayout === "thin";

  const properties: NodeDetailRow[] = getExtractedDataProperties(
    attributes,
    nodeType,
    schema.classes,
    schema.datatypeProperties,
  ).map(({ name, value, definition }) => ({
    id: `${nodeId}|${name}`,
    key: name,
    name: propertyLabel(definition, humanizePredicate(name)),
    value: formatProperty(name, value, inHostPane),
  }));

  const rawProperties = isRecord(attributes.properties) ? attributes.properties : {};
  const extractedAttributes = isRecord(rawProperties.extractedAttributes)
    ? rawProperties.extractedAttributes
    : {};

  const ids: NodeDetailRow[] = [
    {
      id: `${nodeId}|__nodeId`,
      key: "id",
      name: "Node Id",
      value: nodeId,
    },
  ];

  const seenKeys = new Set<string>();
  const appendId = (name: string, value: unknown) => {
    if (seenKeys.has(name) || OMITTED_PROPERTIES.has(name) || !isIdOrInternalProperty(name)) return;
    if (!isPresentValue(value)) return;
    const formatted = formatValue(value);
    // Avoid repeating the node's own id when `properties.id` mirrors `nodeId`.
    if (name === "id" && formatted === nodeId) return;
    seenKeys.add(name);
    ids.push({
      id: `${nodeId}|id:${name}`,
      key: name,
      name: humanizePredicate(name),
      value: formatted,
    });
  };

  for (const [name, value] of Object.entries(rawProperties)) {
    appendId(name, value);
  }
  for (const [name, value] of Object.entries(extractedAttributes)) {
    appendId(name, value);
  }

  return { properties, ids };
};

/**
 * Build the node's property triples for `<TriplesTable hideSubject>`. `predicate`
 * is the ontology label (falling back to the humanized key); `valueType` is the
 * resolved datatype range badge.
 */
export const buildNodePropertyTriples = (
  nodeId: string,
  attributes: Record<string, unknown>,
  nodeType: string | undefined,
  schema: OntologySchemaSlice,
): Triple[] => {
  const subject: TripleNodeRef = {
    id: nodeId,
    label:
      typeof attributes.label === "string" && attributes.label.trim()
        ? attributes.label
        : nodeId,
    type: nodeType ?? null,
  };

  const inHostPane = getHost().preferredLayout === "thin";

  return getExtractedDataProperties(
    attributes,
    nodeType,
    schema.classes,
    schema.datatypeProperties,
  ).map(({ name, value, definition }) => ({
    id: `${nodeId}|${name}`,
    kind: "property" as const,
    subject,
    predicate: propertyLabel(definition, humanizePredicate(name)),
    object: null,
    value: formatProperty(name, value, inHostPane),
    valueType: datatypeLabel(definition?.["rdfs:range"]),
  }));
};
