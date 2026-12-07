import { newTally, profileFields, recordValue, type FieldTally } from "./fieldProfiles";
import { byName } from "./names";
import { describeRelation, type RelationLinks } from "./relations";
import {
  BLUEPRINT_NO_NAME,
  type Blueprint,
  type BlueprintGraph,
  type BlueprintHints,
  type BlueprintKind,
  type KindHierarchyLink,
} from "./types";

export { BLUEPRINT_NO_NAME };
export type {
  Blueprint,
  BlueprintGraph,
  BlueprintHints,
  BlueprintKind,
  BlueprintLink,
  BlueprintNode,
  BlueprintRelation,
  FieldProfile,
  FieldRole,
  FieldType,
  KindHierarchyLink,
  ParentEnd,
  RelationCharacter,
  RelationPair,
} from "./types";

const nameOrNone = (name: string | null | undefined): string =>
  typeof name === "string" && name.length > 0 ? name : BLUEPRINT_NO_NAME;

const WHOLE_NUMBER = /^-?\d+$/;

const hasOwn = (record: Readonly<Record<string, unknown>>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

/** `record[key]` when the record has its own such key (so `constructor` is never inherited). */
export const ownValue = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  record && hasOwn(record, key) ? record[key] : undefined;

const statedHierarchy = (
  links: readonly KindHierarchyLink[] | undefined,
): KindHierarchyLink[] | undefined => {
  if (!links || links.length === 0) return undefined;
  const unique = new Map<string, KindHierarchyLink>();
  for (const { kind, parent } of links) unique.set(`${kind}\u0000${parent}`, { kind, parent });
  return [...unique.values()].sort((a, b) => byName(a.kind, b.kind) || byName(a.parent, b.parent));
};

/**
 * Infer a Dataset's Blueprint from its nodes and links: kinds with counts and field profiles,
 * relations with counts, kind pairs and character, and every field profiled across the
 * Dataset. Pure and deterministic: the same graph and hints give the same plain-JSON result.
 *
 * Input-agnostic on purpose: any format (node-link, a CSV with foreign keys, a nested JSON
 * tree) can feed it once it is read as nodes and links. Node ids are expected to be unique;
 * links whose ends are not nodes are skipped.
 */
export const inferBlueprint = (graph: BlueprintGraph, hints: BlueprintHints = {}): Blueprint => {
  const kindOf = new Map<string, string>();
  let idsAreNumeric = graph.nodes.length > 0;
  for (const node of graph.nodes) {
    if (!kindOf.has(node.id)) kindOf.set(node.id, nameOrNone(node.kind));
    if (idsAreNumeric && !WHOLE_NUMBER.test(node.id)) idsAreNumeric = false;
  }

  // Fields, per kind and across the Dataset.
  const kindCounts = new Map<string, number>();
  const kindTallies = new Map<string, Map<string, FieldTally>>();
  const allTallies = new Map<string, FieldTally>();
  const scopes: FieldTally[] = [];
  for (const node of graph.nodes) {
    const kind = nameOrNone(node.kind);
    kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
    let tallies = kindTallies.get(kind);
    if (!tallies) {
      tallies = new Map();
      kindTallies.set(kind, tallies);
    }
    for (const field in node.fields) {
      if (!hasOwn(node.fields, field)) continue;
      let kindTally = tallies.get(field);
      if (!kindTally) {
        kindTally = newTally();
        tallies.set(field, kindTally);
      }
      let allTally = allTallies.get(field);
      if (!allTally) {
        allTally = newTally();
        allTallies.set(field, allTally);
      }
      scopes[0] = kindTally;
      scopes[1] = allTally;
      recordValue(scopes, node.id, node.fields[field], kindOf);
    }
  }

  // A kind's own role hints win over the Dataset's, in that kind's profiles only.
  const kindRoleHints = (kind: string) => {
    const own = ownValue(hints.kindFieldRoles, kind);
    return own ? { ...hints.fieldRoles, ...own } : hints.fieldRoles;
  };
  const kinds: BlueprintKind[] = [...kindCounts.entries()]
    .sort(([a, countA], [b, countB]) => countB - countA || byName(a, b))
    .map(([name, count]) => ({
      name,
      count,
      fields: profileFields(kindTallies.get(name)!, count, kindRoleHints(name), idsAreNumeric),
    }));

  // Relations.
  const relationLinks = new Map<string, RelationLinks>();
  for (const link of graph.links) {
    if (!kindOf.has(link.source) || !kindOf.has(link.target)) continue;
    const name = nameOrNone(link.relation);
    let links = relationLinks.get(name);
    if (!links) {
      links = { sources: [], targets: [] };
      relationLinks.set(name, links);
    }
    links.sources.push(link.source);
    links.targets.push(link.target);
  }
  const linkDirection = hints.linkDirection ?? "meaningful";
  const relations = [...relationLinks.entries()]
    .map(([name, links]) =>
      describeRelation(name, links, kindOf, {
        hint: ownValue(hints.relationCharacters, name),
        parentEndHint: ownValue(hints.parentEnds, name),
        linkDirection,
      }),
    )
    .sort((a, b) => b.count - a.count || byName(a.name, b.name));

  const kindHierarchy = statedHierarchy(hints.kindHierarchy);
  return {
    kinds,
    relations,
    fields: profileFields(allTallies, graph.nodes.length, hints.fieldRoles, idsAreNumeric),
    ...(kindHierarchy ? { kindHierarchy } : {}),
  };
};
