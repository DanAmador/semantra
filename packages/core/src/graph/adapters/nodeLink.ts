import type { GraphLink, GraphNode, GraphPayload } from "../../api/graphSchemas";
import { inferBlueprint, ownValue } from "../blueprint/inferBlueprint";
import { byName } from "../blueprint/names";
import { relationCharacter, type RelationLinks } from "../blueprint/relations";
import type {
  Blueprint,
  BlueprintHints,
  BlueprintLink,
  BlueprintNode,
  FieldRole,
  ParentEnd,
  RelationCharacter,
} from "../blueprint/types";

import type {
  MappingFieldRole,
  MappingKindReading,
  MappingReadings,
  MappingRelationReading,
} from "./graphFiles";
import { blueprintRoleOf, kindPlaces, mappedPlaces } from "./mappingRoles";
import {
  detectEdgeIdField,
  detectEdgeKindField,
  detectIdField,
  detectLabelField,
  detectPosition,
  ENDPOINT_FIELDS,
  flattenFields,
  isRecord,
  linkEnds,
  nonEmptyString,
  positionSourceNamed,
  positionSourceOf,
  splitPartNames,
  toId,
  type PartName,
  type PositionSource,
  type RawRecord,
} from "./nodeLinkFields";

/**
 * NetworkX node-link JSON (`json_graph.node_link_data`) -> Semantra's canonical payload.
 *
 * A node-link file has its fields detected (`nodeLinkFields.ts`): the id is the field matching
 * the links' ends, the label the most name-like text field, a link's kind a short list of text
 * values, and every field is kept, flattened. It accepts `links` or `edges`, string or numeric
 * ids, and ends given as ids or `{ id }` objects. Graphify's `graph.json` is read the way
 * Graphify reads it by a ready mapping (`readyMappings.ts`, #141), not by a branch here.
 * Pure and framework-free.
 */

/** How a node-link file is read: its fields detected, or named in a Mapping. One way since #141. */
export type NodeLinkFormat = "node-link";

/** Which source field fills each Semantra role; `null` when the file has no such field. */
export interface NodeLinkFieldMapping {
  format: NodeLinkFormat;
  /** The node field whose values are the node ids that links point at. */
  id: string;
  kind: string | null;
  label: string | null;
  /**
   * The label field when it holds CAD `part^assembly` names: each node is labelled with the
   * part and gets an `assembly` property.
   */
  assembly: string | null;
  /** Where each node's `position` property is read from: a field, or `x,y` / `x,y,z`. */
  position: string | null;
  /**
   * Fields that fill in the position, in order, for a node whose `position` field has none
   * (#189): files dropped together that both place their records, a CAD export's `center_world`
   * read first and its metadata's `center` filling in. Absent when there are none.
   */
  positionFillIns?: string[];
  cluster: string | null;
  clusterName: string | null;
  edgeKind: string | null;
  /** The link field used as each link's id; `null` when ids are made from its ends and kind. */
  edgeId: string | null;
  confidence: string | null;
  /** `source_file:source_location` when nodes carry a file anchor. */
  sourceLocation: string | null;
}

export interface NodeLinkStats {
  nodeCount: number;
  linkCount: number;
  /** Nodes dropped because they had no usable id or repeated an earlier id. */
  skippedNodes: number;
  /** Links dropped because an identical `source|relation|target` was already kept. */
  duplicateLinks: number;
  /** Links dropped because an endpoint is not a node in the file. */
  danglingLinks: number;
  /** Distinct non-null cluster ids across nodes. */
  clusterCount: number;
  kindCounts: Record<string, number>;
  /** Links per relation (`relation`, else `type`); links with neither are not counted. */
  relationCounts: Record<string, number>;
  confidenceCounts: Record<string, number>;
  hyperedgeCount: number;
  /** Nodes that were given a `position`. */
  positionedNodes: number;
  /** Fields left out because they hold lists of objects or lists of lists (flattened names). */
  droppedNodeFields: string[];
  droppedLinkFields: string[];
}

export interface NodeLinkParseResult {
  payload: GraphPayload;
  mapping: NodeLinkFieldMapping;
  stats: NodeLinkStats;
  /** Kinds, relations, what connects to what, and each relation's character. */
  blueprint: Blueprint;
  /** The file's own `directed` flag (Graphify defaults to undirected). */
  directed: boolean;
  /** The file's own name for the graph (a root `filename`, `name` or `title`). */
  name: string | null;
}

/** What a caller already knows about a file, which detection would otherwise guess. */
export interface NodeLinkOptions {
  /** The node field naming each node's kind (`parseGraphFiles` writes `kind`). */
  kindField?: string;
  /** Relations whose source contains their target: they build a Hierarchy. */
  containmentRelations?: readonly string[];
  /** A Mapping's corrections, read over the fields (see `MappingReadings`). */
  readings?: MappingReadings;
}

/** A file that is not a node-link graph. The message is written for end users. */
export class NodeLinkParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NodeLinkParseError";
  }
}

const hasField = (records: readonly RawRecord[], field: string): boolean =>
  records.some((record) => record[field] !== undefined && record[field] !== null);

const increment = (counts: Record<string, number>, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/** `properties` less the hidden fields, or `undefined` when nothing is left. */
const without = (
  properties: Record<string, unknown> | undefined,
  hidden: ReadonlySet<string>,
): Record<string, unknown> | undefined => {
  if (properties === undefined) return undefined;
  const kept =
    hidden.size === 0
      ? properties
      : Object.fromEntries(Object.entries(properties).filter(([name]) => !hidden.has(name)));
  return Object.keys(kept).length > 0 ? kept : undefined;
};

/** A Mapping's corrections, looked up by the names the files give kinds and relations. */
interface Readings {
  kinds: readonly MappingKindReading[];
  relations: readonly MappingRelationReading[];
  linkDirection: "meaningful" | "arbitrary" | undefined;
  hiddenLinkFields: ReadonlySet<string>;
  /** A kind's corrections: the kind as the files name it, "" for records without one. */
  kind: (kind: string) => MappingKindReading | undefined;
  /** The name a kind is shown under. */
  kindName: (kind: string | undefined) => string | undefined;
  /** The name a relation is shown under. */
  relationName: (relation: string | undefined) => string | undefined;
}

const readingsOf = (readings: MappingReadings | undefined): Readings => {
  const kinds = new Map(readings?.kinds.map((reading) => [reading.kind, reading]));
  const relations = new Map(readings?.relations.map((reading) => [reading.relation, reading]));
  const renamed = (name: string | undefined, rename: string | undefined) => (rename === undefined ? name : rename);
  return {
    kinds: readings?.kinds ?? [],
    relations: readings?.relations ?? [],
    linkDirection: readings?.linkDirection,
    hiddenLinkFields: new Set(readings?.hiddenLinkFields),
    kind: (kind) => kinds.get(kind),
    kindName: (kind) => renamed(kind, kinds.get(kind ?? "")?.rename),
    relationName: (relation) => renamed(relation, relations.get(relation ?? "")?.rename),
  };
};

/** The fields a kind's reading gives one role, in the order it lists them. */
const fieldsWithRole = (reading: MappingKindReading, role: MappingFieldRole): string[] =>
  Object.keys(reading.roles).filter((field) => reading.roles[field] === role);

/** The role a kind's reading sets for a field; `undefined` when it reads as the data suggests. */
const roleIn = (reading: MappingKindReading, field: string | null): MappingFieldRole | undefined =>
  field === null ? undefined : ownValue(reading.roles, field);

/** The mapping fields every format reads the same way. */
const sharedMapping = (nodes: readonly RawRecord[]) => ({
  kind: hasField(nodes, "file_type") ? "file_type" : hasField(nodes, "type") ? "type" : null,
  cluster: hasField(nodes, "community") ? "community" : null,
  clusterName: hasField(nodes, "community_name") ? "community_name" : null,
  sourceLocation: hasField(nodes, "source_file")
    ? hasField(nodes, "source_location")
      ? "source_file:source_location"
      : "source_file"
    : null,
});

/**
 * How one file's records become payload nodes and links, by the fields detected in it or named
 * in its Mapping. `index` is a node record's position in the file's node records.
 */
interface RecordReader {
  mapping: NodeLinkFieldMapping;
  nodeId: (record: RawRecord) => string | null;
  nodeKind: (record: RawRecord) => string | undefined;
  nodeLabel: (record: RawRecord, index: number) => string | undefined;
  nodeProperties: (record: RawRecord, index: number) => Record<string, unknown> | undefined;
  /** Whether a node's kind is placed: its `position` property is read, not the file's own. */
  hasPlace: (record: RawRecord) => boolean;
  /**
   * What the Blueprint profiles for a node: only fields the payload keeps, as properties or
   * as what the node is read by (its id, kind and name).
   */
  blueprintFields: (record: RawRecord, properties: Record<string, unknown> | undefined) => RawRecord;
  linkKind: (record: RawRecord) => string | undefined;
  linkId: (record: RawRecord, source: string, kind: string | undefined, target: string) => string;
  linkProperties: (record: RawRecord) => Record<string, unknown> | undefined;
  confidence: (record: RawRecord) => string | undefined;
  droppedNodeFields: ReadonlySet<string>;
  droppedLinkFields: ReadonlySet<string>;
}

const madeLinkId = (source: string, kind: string | undefined, target: string): string =>
  `${source}|${kind ?? ""}|${target}`;

const relationOrType = (record: RawRecord): string | undefined =>
  nonEmptyString(record.relation) ?? nonEmptyString(record.type);

const fileTypeOrType = (record: RawRecord): string | undefined =>
  nonEmptyString(record.file_type) ?? nonEmptyString(record.type);

/** Any other node-link file's fields, detected from the data. */
const detectFields = (
  nodes: readonly RawRecord[],
  links: readonly RawRecord[],
  options: NodeLinkOptions,
): NodeLinkFieldMapping => {
  const idDetection = detectIdField(nodes, links);
  if (idDetection.field === null) {
    throw new NodeLinkParseError(
      idDetection.reason === "no-match"
        ? "None of the node fields matches the links' source and target values, so the links can't be connected."
        : "None of the node fields has a different value on every node, so the nodes can't be told apart.",
    );
  }
  const id = idDetection.field;
  const label = detectLabelField(nodes, id);
  const splits = label !== null && splitPartNames(nodes.map((record) => nonEmptyString(record[label]))) !== null;
  const { kindField } = options;
  // With kinds, a position need only cover the kinds that have one (parts, not their groups).
  const position = detectPosition(
    nodes,
    kindField === undefined ? undefined : (record) => nonEmptyString(record[kindField]),
  );
  const nodeIds = new Set(nodes.flatMap((record) => toId(record[id]) ?? []));
  return {
    format: "node-link",
    id,
    label,
    assembly: splits ? label : null,
    position: position?.name ?? null,
    edgeKind: detectEdgeKindField(links),
    edgeId: detectEdgeIdField(links, nodeIds),
    confidence: links.some((record) => nonEmptyString(record.confidence) !== undefined) ? "confidence" : null,
    ...sharedMapping(nodes),
    ...(kindField === undefined ? {} : { kind: kindField }),
  };
};

/** How one kind's nodes are read: the Mapping's fields, with that kind's corrections. */
interface KindPlan {
  /** The field each node is called by. */
  label: string | null;
  /** Each node's part and assembly, by node record index, when the kind's names are cut at `^`. */
  parts: readonly (PartName | null)[] | null;
  position: PositionSource | null;
  /** Top-level fields not read into the properties. */
  skip: ReadonlySet<string>;
  /** Fields left out of the properties and the Blueprint, flattened names included. */
  hidden: ReadonlySet<string>;
  /** Fields kept as `null` when a node has them empty. */
  keepNull: ReadonlySet<string> | undefined;
  /** Fields each node is read by, left out of its properties yet still profiled. */
  profiledOnly: readonly string[];
}

/**
 * A reader for fields already known, detected just now or saved in a Mapping, with the
 * Mapping's corrections for each kind. What depends on the data (the suffix every
 * `part^assembly` name shares) is worked out again from the records.
 */
const fieldsReader = (
  mapping: NodeLinkFieldMapping,
  nodes: readonly RawRecord[],
  readings: Readings,
): RecordReader => {
  const { id, label, edgeKind, edgeId } = mapping;
  const assemblyField = mapping.assembly;
  const partNames =
    assemblyField === null ? null : splitPartNames(nodes.map((record) => nonEmptyString(record[assemblyField])));
  const kindField = mapping.kind;
  const nodeKind =
    kindField === null || kindField === "file_type" || kindField === "type"
      ? fileTypeOrType
      : (record: RawRecord) => nonEmptyString(record[kindField]);
  const position = positionSourceOf(mappedPlaces(mapping));
  const textConfidence = mapping.confidence !== null;

  const asDetected: KindPlan = {
    label,
    parts: partNames,
    position,
    skip: new Set(position?.fields ?? []),
    hidden: new Set(),
    keepNull: undefined,
    profiledOnly: [],
  };

  /** One kind's names in a field, by node record index; other kinds' nodes have none. */
  const namesOf = (kind: string, field: string) =>
    nodes.map((record) => ((nodeKind(record) ?? "") === kind ? nonEmptyString(record[field]) : undefined));

  const correctedPlan = (reading: MappingKindReading): KindPlan => {
    // The Name: the field the reading sets, else the Mapping's, unless the reading gives it another role.
    const named = fieldsWithRole(reading, "name")[0];
    const name = named ?? (roleIn(reading, label) === undefined ? label : null);
    // Cut at ^: as detected across the file, as told, or, for a Name the reading chose, as
    // detected on this kind's own names.
    let parts: readonly (PartName | null)[] | null = null;
    if (name !== null && reading.cutAtCaret !== false) {
      if (name === assemblyField && partNames !== null) {
        parts = partNames;
      } else if (reading.cutAtCaret === true) {
        parts = splitPartNames(namesOf(reading.kind, name).map((text) => (text?.includes("^") ? text : undefined)));
      } else if (name !== label) {
        parts = splitPartNames(namesOf(reading.kind, name));
      }
    }
    // The Place: the fields the reading sets, else the Mapping's, unless the reading gives it another role.
    const place = positionSourceOf(kindPlaces(mapping, reading));

    const hidden = new Set(fieldsWithRole(reading, "hide"));
    // Hiding the Place hides every field it is read from (`x,y` is `x` and `y`).
    if (mapping.position !== null && roleIn(reading, mapping.position) === "hide") {
      for (const field of positionSourceNamed(mapping.position).fields) hidden.add(field);
    }
    const profiledOnly: string[] = [];
    // Each node is read by its id and kind fields: hidden, they leave its properties only.
    for (const field of [id, kindField]) {
      if (field !== null && hidden.delete(field)) profiledOnly.push(field);
    }
    // A Name the reading sets is the label only, unless cut at ^: then the full name stays.
    if (named !== undefined && parts === null) profiledOnly.push(named);
    const skip = new Set([...(place?.fields ?? []), ...hidden, ...profiledOnly]);
    const keepNull = new Set(
      Object.keys(reading.roles).filter((field) => reading.roles[field] !== "hide" && !skip.has(field)),
    );
    return { label: name, parts, position: place, skip, hidden, keepNull, profiledOnly };
  };

  const plans = new Map<string, KindPlan>();
  const planOf =
    readings.kinds.length === 0
      ? () => asDetected
      : (record: RawRecord): KindPlan => {
          const kind = nodeKind(record) ?? "";
          let plan = plans.get(kind);
          if (!plan) {
            const reading = readings.kind(kind);
            plan = reading ? correctedPlan(reading) : asDetected;
            plans.set(kind, plan);
          }
          return plan;
        };

  const hiddenLinks = readings.hiddenLinkFields;
  const skipOnLinks = hiddenLinks.size === 0 ? ENDPOINT_FIELDS : new Set([...ENDPOINT_FIELDS, ...hiddenLinks]);
  const droppedNodeFields = new Set<string>();
  const droppedLinkFields = new Set<string>();
  return {
    mapping,
    nodeId: (record) => toId(record[id]),
    nodeKind,
    nodeLabel: (record, index) => {
      const plan = planOf(record);
      return plan.parts?.[index]?.label ?? (plan.label === null ? undefined : nonEmptyString(record[plan.label]));
    },
    nodeProperties: (record, index) => {
      const plan = planOf(record);
      const properties: Record<string, unknown> = {};
      flattenFields(record, plan.skip, properties, droppedNodeFields, plan.keepNull);
      const assembly = plan.parts?.[index]?.assembly;
      // A file's own `assembly` field wins over one read from the name.
      if (assembly !== undefined && properties.assembly === undefined) properties.assembly = assembly;
      const place = plan.position?.read(record);
      if (place) properties.position = place;
      return without(properties, plan.hidden);
    },
    hasPlace: (record) => planOf(record).position !== null,
    blueprintFields: (record, properties) => {
      const { profiledOnly } = planOf(record);
      if (profiledOnly.length === 0) return properties ?? {};
      const fields: RawRecord = { ...properties };
      for (const field of profiledOnly) if (record[field] !== undefined) fields[field] = record[field];
      return fields;
    },
    linkKind:
      edgeKind === "relation" || edgeKind === "type"
        ? relationOrType
        : (record) => (edgeKind === null ? undefined : nonEmptyString(record[edgeKind])),
    linkId: (record, source, kind, target) =>
      edgeId === null ? madeLinkId(source, kind, target) : (toId(record[edgeId]) ?? madeLinkId(source, kind, target)),
    linkProperties: (record) => {
      const properties: Record<string, unknown> = {};
      flattenFields(record, skipOnLinks, properties, droppedLinkFields);
      return without(properties, hiddenLinks);
    },
    confidence: (record) => (textConfidence ? nonEmptyString(record.confidence) : undefined),
    droppedNodeFields,
    droppedLinkFields,
  };
};

const readerFor = (mapping: NodeLinkFieldMapping, nodes: readonly RawRecord[], readings: Readings): RecordReader =>
  fieldsReader(mapping, nodes, readings);

/**
 * Each kind's corrected roles as Blueprint roles, keyed by the name the kind is shown under;
 * a Place is read into `position`, and a hidden field has no role (it is gone). A kind has one
 * Name: when a reading moves it, the Mapping's label field is just kept in that kind.
 */
const kindRoleHints = (
  readings: Readings,
  label: string | null,
): Record<string, Record<string, FieldRole>> | undefined => {
  const byKind = new Map<string, Map<string, FieldRole>>();
  for (const reading of readings.kinds) {
    const kind = readings.kindName(reading.kind) ?? "";
    const roles = byKind.get(kind) ?? new Map<string, FieldRole>();
    const named = fieldsWithRole(reading, "name")[0];
    if (named !== undefined && label !== null && named !== label && roleIn(reading, label) === undefined) {
      roles.set(label, blueprintRoleOf("keep"));
    }
    for (const [field, role] of Object.entries(reading.roles)) {
      if (role === "place") roles.set("position", "position");
      else if (role !== "hide") roles.set(field, blueprintRoleOf(role));
    }
    if (roles.size > 0) byKind.set(kind, roles);
  }
  if (byKind.size === 0) return undefined;
  return Object.fromEntries([...byKind].map(([kind, roles]) => [kind, Object.fromEntries(roles)]));
};

/**
 * What the adapter already knows about the Blueprint: the Mapping's fields and roles, its
 * containment relations, and its corrections, which win. A file's link direction counts only
 * when it says it is directed, or a reading says so (Graphify's ready mapping does).
 */
const blueprintHints = (
  mapping: NodeLinkFieldMapping,
  directed: boolean,
  readings: Readings,
  containment: readonly string[] = [],
): BlueprintHints => {
  const fieldRoles: Record<string, FieldRole> = { [mapping.id]: "id" };
  if (mapping.label) fieldRoles[mapping.label] = "label";
  if (mapping.kind) fieldRoles[mapping.kind] = "category";
  if (mapping.cluster) fieldRoles[mapping.cluster] = "category";
  if (mapping.clusterName) fieldRoles[mapping.clusterName] = "category";
  if (mapping.sourceLocation) fieldRoles.source_file = "path";
  if (mapping.assembly) fieldRoles.assembly = "category";
  if (mapping.position) fieldRoles.position = "position";

  // Relations whose source contains their target, parent first; a reading's meaning wins.
  const characters = new Map<string, RelationCharacter>();
  const parentEnds = new Map<string, ParentEnd>();
  for (const relation of containment) {
    characters.set(relation, "containment");
    parentEnds.set(relation, "source");
  }
  for (const { relation, meaning } of readings.relations) {
    if (meaning === undefined) continue;
    characters.set(relation, meaning);
    // Containment set by a reading reads parent to child, as stored after any flip.
    if (meaning === "containment") parentEnds.set(relation, "source");
    else parentEnds.delete(relation);
  }
  const shown = <T>(byRelation: ReadonlyMap<string, T>): Record<string, T> =>
    Object.fromEntries([...byRelation].map(([relation, value]) => [readings.relationName(relation) ?? "", value]));
  const kindFieldRoles = kindRoleHints(readings, mapping.label);
  return {
    fieldRoles,
    ...(characters.size > 0 ? { relationCharacters: shown(characters), parentEnds: shown(parentEnds) } : {}),
    ...(kindFieldRoles ? { kindFieldRoles } : {}),
    linkDirection: readings.linkDirection ?? (directed ? "meaningful" : "arbitrary"),
  };
};

/**
 * The relations (as the files name them) whose links a reading flips. A flip reverses a
 * containment or a dependency: the reading's meaning, else the Mapping's, else what the
 * stored links suggest. On any other meaning it is ignored.
 */
const flippedRelations = (
  readings: Readings,
  hints: BlueprintHints,
  linksOf: (relation: string) => RelationLinks,
): Set<string> => {
  const flipped = new Set<string>();
  for (const reading of readings.relations) {
    if (reading.flipped !== true) continue;
    const shown = readings.relationName(reading.relation) ?? "";
    const meaning =
      reading.meaning ??
      ownValue(hints.relationCharacters, shown) ??
      relationCharacter(shown, linksOf(reading.relation), {
        hint: undefined,
        parentEndHint: undefined,
        linkDirection: hints.linkDirection ?? "meaningful",
      }).character;
    if (meaning === "containment" || meaning === "dependency") flipped.add(reading.relation);
  }
  return flipped;
};

/** The raw arrays, or a user-readable error naming what is missing. */
const readArrays = (json: unknown): { nodes: unknown[]; links: unknown[]; root: RawRecord } => {
  if (!isRecord(json)) {
    throw new NodeLinkParseError(
      'This file is not a graph. A graph file is a JSON object with "nodes" and "links" lists.',
    );
  }
  if (!Array.isArray(json.nodes)) {
    throw new NodeLinkParseError(
      'This file has no "nodes" list. A graph file needs "nodes" and "links".',
    );
  }
  const links = Array.isArray(json.links) ? json.links : Array.isArray(json.edges) ? json.edges : null;
  if (!links) {
    throw new NodeLinkParseError(
      'This file has no "links" or "edges" list. A graph file needs "nodes" and "links".',
    );
  }
  return { nodes: json.nodes, links, root: json };
};

/** The file's own name for the graph: a root `filename`, `name` or `title`. */
const graphName = (root: RawRecord): string | null => {
  for (const key of ["filename", "name", "title"]) {
    const name = nonEmptyString(root[key]);
    if (name !== undefined) return name.trim();
  }
  return null;
};

/**
 * Which field fills each role in a node-link file, detected from the data.
 * Throws {@link NodeLinkParseError} when the value is not a node-link graph.
 */
export const detectNodeLinkFields = (json: unknown, options: NodeLinkOptions = {}): NodeLinkFieldMapping => {
  const { nodes, links } = readArrays(json);
  const nodeRecords = nodes.filter(isRecord);
  const linkRecords = links.filter(isRecord);
  return detectFields(nodeRecords, linkRecords, options);
};

/** Parse node-link JSON with its fields detected. Throws {@link NodeLinkParseError}. */
export const parseNodeLink = (json: unknown, options: NodeLinkOptions = {}): NodeLinkParseResult =>
  readNodeLink(json, detectNodeLinkFields(json, options), options);

/**
 * Read node-link JSON with fields already known (detected, or saved in a Mapping) into a
 * canonical payload, the field mapping, a Blueprint and stats. Throws {@link NodeLinkParseError}
 * when the value is not a node-link graph.
 */
export const readNodeLink = (
  json: unknown,
  fields: NodeLinkFieldMapping,
  options: NodeLinkOptions = {},
): NodeLinkParseResult => {
  const { nodes: rawNodes, links: rawLinks, root } = readArrays(json);
  const nodeRecords = rawNodes.filter(isRecord);
  const linkRecords = rawLinks.filter(isRecord);
  const readings = readingsOf(options.readings);
  const reader = readerFor(fields, nodeRecords, readings);
  const { mapping } = reader;

  const kindCounts: Record<string, number> = {};
  const relationCounts: Record<string, number> = {};
  const confidenceCounts: Record<string, number> = {};
  const clusters = new Set<string>();
  let skippedNodes = rawNodes.length - nodeRecords.length;
  let positionedNodes = 0;

  const nodes: GraphNode[] = [];
  const nodeIds = new Set<string>();
  const blueprintNodes: BlueprintNode[] = [];
  nodeRecords.forEach((record, index) => {
    const id = reader.nodeId(record);
    if (id === null || nodeIds.has(id)) {
      skippedNodes += 1;
      return;
    }
    nodeIds.add(id);
    // The kind as the files name it picks its corrections; it is shown under its new name.
    const kind = readings.kindName(reader.nodeKind(record));
    if (kind) increment(kindCounts, kind);
    if (record.community !== undefined && record.community !== null) {
      clusters.add(String(record.community));
    }
    const properties = reader.nodeProperties(record, index);
    if (properties?.position !== undefined && reader.hasPlace(record)) positionedNodes += 1;
    blueprintNodes.push({ id, kind: kind ?? null, fields: reader.blueprintFields(record, properties) });
    nodes.push({
      id,
      label: reader.nodeLabel(record, index) ?? id,
      ...(kind ? { type: kind } : {}),
      ...(properties ? { properties } : {}),
    });
  });

  const directed = root.directed === true;
  const hints = blueprintHints(mapping, directed, readings, options.containmentRelations);
  /** One relation's links as stored, between nodes of the file. */
  const storedLinks = (relation: string): RelationLinks => {
    const found: RelationLinks = { sources: [], targets: [] };
    for (const record of linkRecords) {
      if ((reader.linkKind(record) ?? "") !== relation) continue;
      const { source, target } = linkEnds(record);
      if (source === null || target === null || !nodeIds.has(source) || !nodeIds.has(target)) continue;
      found.sources.push(source);
      found.targets.push(target);
    }
    return found;
  };
  const flipped = flippedRelations(readings, hints, storedLinks);

  let duplicateLinks = 0;
  let danglingLinks = rawLinks.length - linkRecords.length;
  const links: GraphLink[] = [];
  const linkIds = new Set<string>();
  const blueprintLinks: BlueprintLink[] = [];
  for (const record of linkRecords) {
    const { source, target } = linkEnds(record);
    if (source === null || target === null || !nodeIds.has(source) || !nodeIds.has(target)) {
      danglingLinks += 1;
      continue;
    }
    const edgeKind = reader.linkKind(record);
    // Ids come from the link as stored, so a correction never changes one.
    const id = reader.linkId(record, source, edgeKind, target);
    if (linkIds.has(id)) {
      duplicateLinks += 1;
      continue;
    }
    linkIds.add(id);
    const relation = readings.relationName(edgeKind);
    const [from, to] = flipped.has(edgeKind ?? "") ? [target, source] : [source, target];
    if (relation) increment(relationCounts, relation);
    blueprintLinks.push({ source: from, target: to, relation: relation ?? null });
    const confidence = reader.confidence(record);
    if (confidence) increment(confidenceCounts, confidence);
    const properties = reader.linkProperties(record);
    links.push({
      id,
      source: from,
      target: to,
      ...(relation ? { type: relation } : {}),
      ...(properties ? { properties } : {}),
    });
  }

  const hyperedges = Array.isArray(root.hyperedges)
    ? root.hyperedges
    : isRecord(root.graph) && Array.isArray(root.graph.hyperedges)
      ? root.graph.hyperedges
      : [];

  return {
    payload: { nodes, links },
    mapping,
    blueprint: inferBlueprint({ nodes: blueprintNodes, links: blueprintLinks }, hints),
    directed,
    name: graphName(root),
    stats: {
      nodeCount: nodes.length,
      linkCount: links.length,
      skippedNodes,
      duplicateLinks,
      danglingLinks,
      clusterCount: clusters.size,
      kindCounts,
      relationCounts,
      confidenceCounts,
      hyperedgeCount: hyperedges.length,
      positionedNodes,
      droppedNodeFields: [...reader.droppedNodeFields].sort(byName),
      droppedLinkFields: [...reader.droppedLinkFields].sort(byName),
    },
  };
};
