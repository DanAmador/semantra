import { ownValue } from "../blueprint/inferBlueprint";
import type { Blueprint, FieldProfile, FieldRole } from "../blueprint/types";

import type { Mapping, MappingFieldRole, MappingKindReading } from "./graphFiles";
import type { NodeLinkFieldMapping } from "./nodeLink";

/**
 * The roles the Mapping panel shows for each field (#143): Name, Group by, Place, Measure,
 * Folder path, Description, Points at, Id, Just keep, Hide. Its first guesses are a little
 * stricter than the Blueprint's field roles: only text with at least two values is worth
 * grouping by, a numeric category reads better as a measure, and the name of a cluster (Graphify's
 * `community_name`) names the Groups rather than being one. A Mapping's readings hold only
 * the roles a user changed.
 */

/** The panel role for each Blueprint role that has no rule of its own. */
const FROM_BLUEPRINT: Partial<Record<FieldRole, MappingFieldRole>> = {
  id: "id",
  number: "measure",
  path: "path",
  text: "description",
  reference: "reference",
  label: "name",
};

const TO_BLUEPRINT: Record<Exclude<MappingFieldRole, "hide">, FieldRole> = {
  name: "label",
  group: "category",
  place: "position",
  measure: "number",
  path: "path",
  description: "text",
  reference: "reference",
  id: "id",
  keep: "other",
};

/** The panel's first guess for a field (#143): stricter than the Blueprint's roles. */
export const defaultFieldRole = (profile: FieldProfile, fields: NodeLinkFieldMapping): MappingFieldRole => {
  if (profile.name === fields.label || profile.name === "label") return "name";
  if (profile.role === "position" || profile.name === "position") return "place";
  if (profile.name === fields.cluster) return "group";
  // `community_name` names the community Groups; it is not a grouping of its own.
  if (profile.name === fields.clusterName) return "keep";
  if (profile.role === "category") {
    if (profile.distinct < 2 || profile.type === "boolean") return "keep";
    return profile.type === "number" ? "measure" : "group";
  }
  return FROM_BLUEPRINT[profile.role] ?? "keep";
};

/**
 * name→label, group→category, place→position, measure→number, path→path, description→text,
 * reference→reference, id→id, keep→other; hide has no Blueprint role (the field is gone).
 */
export const blueprintRoleOf = (role: Exclude<MappingFieldRole, "hide">): FieldRole => TO_BLUEPRINT[role];

/** The fields a Mapping reads each node's place from, in order: its position, then its fill-ins. */
export const mappedPlaces = (fields: NodeLinkFieldMapping): string[] =>
  fields.position === null ? [] : [fields.position, ...(fields.positionFillIns ?? [])];

/**
 * The fields one kind's Place is read from, in order, the first that has one winning (#189): the
 * fields its reading makes the Place, in the order it lists them; else the Mapping's, less any
 * fill-in the reading gives another role. None when the reading gives the Mapping's own position
 * field another role: its fill-ins only ever fill in for it.
 */
export const kindPlaces = (fields: NodeLinkFieldMapping, reading: MappingKindReading | undefined): string[] => {
  const mapped = mappedPlaces(fields);
  if (!reading) return mapped;
  const set = Object.keys(reading.roles).filter((field) => reading.roles[field] === "place");
  if (set.length > 0) return set;
  if (fields.position !== null && ownValue(reading.roles, fields.position) !== undefined) return [];
  return mapped.filter((field) => ownValue(reading.roles, field) === undefined);
};

/**
 * Every kind's roles: the readings' roles where set, else `defaultFieldRole`. Keyed by the
 * kind as the files name it, and by each field as the files name it: the Dataset's
 * `position` is listed under the field it is read from (`center`). A kind has one Name and
 * one Place: a reading that sets one turns a first guess of the same role into Just keep. A
 * Place read from several fields in turn (`kindPlaces`) lists each as a Place, first the one
 * read first, so the kind's first Place is where it is read from.
 */
export const mappingFieldRoles = (
  mapping: Mapping,
  blueprint: Blueprint,
): Record<string, Record<string, MappingFieldRole>> => {
  const { readings } = mapping;
  const named = new Map(readings.kinds.map((reading) => [reading.rename ?? reading.kind, reading.kind]));
  const result: Record<string, Record<string, MappingFieldRole>> = {};
  for (const kind of blueprint.kinds) {
    const fileKind = named.get(kind.name) ?? kind.name;
    const reading = readings.kinds.find((entry) => entry.kind === fileKind);
    const set = Object.entries(reading?.roles ?? {});
    const setsRole = (role: MappingFieldRole) => set.some(([, value]) => value === role);
    const places = kindPlaces(mapping.fields, reading);
    const place = places[0] ?? mapping.fields.position ?? "position";
    const fillIns = new Set(places.slice(1));
    const fieldOf = (profile: FieldProfile) => (profile.name === "position" ? place : profile.name);
    const roles: Record<string, MappingFieldRole> = {};
    if (fillIns.size > 0) {
      const profiled = new Set(kind.fields.map(fieldOf));
      for (const field of places) if (profiled.has(field)) roles[field] = "place";
    }
    for (const profile of kind.fields) {
      const guess = defaultFieldRole(profile, mapping.fields);
      const demoted = (guess === "name" || guess === "place") && setsRole(guess);
      const field = fieldOf(profile);
      roles[field] = fillIns.has(field) ? "place" : demoted ? "keep" : guess;
    }
    for (const [field, role] of set) roles[field] = role;
    result[fileKind] = roles;
  }
  return result;
};
