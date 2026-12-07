import { byName, nameWords } from "./names";
import type { FieldProfile, FieldRole, FieldType } from "./types";

/**
 * Field profiling: one tally per (scope, field), where a scope is one kind's nodes or the
 * whole Dataset. Each value is read once and fed to both of its scopes.
 */

/** A reference: at least this percentage of a field's values are other nodes' ids. */
const REFERENCE_PERCENT = 80;
/** A category: at most this many distinct values... */
const CATEGORY_MAX_DISTINCT = 40;
/** ...and at most this percentage of the scope's node count. */
const CATEGORY_MAX_PERCENT = 20;
/** A path: at least this percentage of its strings are slash-separated. */
const PATH_PERCENT = 50;
/** Text: strings this long on average. */
const TEXT_MEAN_LENGTH = 32;
/**
 * With numeric node ids, a field of small numbers matches ids by accident (`department: 3`),
 * so a reference also needs a name that says so: a last word of `id`/`ids`, or one of these
 * words (or a word starting with `parent`)...
 */
const REFERENCE_WORDS = new Set([
  "ref",
  "refs",
  "reference",
  "references",
  "source",
  "target",
  "from",
  "to",
]);
/** ...or more distinct values than a category can have. */
const nameSaysReference = (name: string): boolean => {
  const words = nameWords(name);
  const last = words[words.length - 1];
  if (last === "id" || last === "ids") return true;
  return words.some((word) => REFERENCE_WORDS.has(word) || word.startsWith("parent"));
};

/** Field names read as the node's display name. */
const LABEL_NAME = /^(label|name|title|display[_\s-]?name)$/i;

/** Tie order when two types are equally common. */
const TYPE_ORDER: readonly FieldType[] = ["string", "number", "boolean", "array", "object"];

export interface FieldTally {
  /** Nodes with a value. */
  present: number;
  typeCounts: number[];
  distinct: Set<string>;
  /** Values equal to the carrying node's own id. */
  ownId: number;
  /**
   * Scalar values plus list items, less those equal to the node's own id: what could point
   * at another node.
   */
  candidates: number;
  /** Candidates that are another node's id. */
  hits: number;
  /** Kind of each hit's node -> hits. */
  hitKinds: Map<string, number>;
  strings: number;
  stringLength: number;
  /** String values shaped like `a/b`. */
  pathLike: number;
  /** First path segment -> distinct path-like values starting with it. */
  pathStarts: Map<string, number>;
}

export const newTally = (): FieldTally => ({
  present: 0,
  typeCounts: [0, 0, 0, 0, 0],
  distinct: new Set(),
  ownId: 0,
  candidates: 0,
  hits: 0,
  hitKinds: new Map(),
  strings: 0,
  stringLength: 0,
  pathLike: 0,
  pathStarts: new Map(),
});

/** Index into {@link TYPE_ORDER}, or -1 for an empty value. */
const typeIndex = (value: unknown): number => {
  switch (typeof value) {
    case "string":
      return 0;
    case "number":
      return Number.isFinite(value) ? 1 : -1;
    case "boolean":
      return 2;
    case "object":
      if (value === null) return -1;
      return Array.isArray(value) ? 3 : 4;
    default:
      return -1;
  }
};

const distinctKey = (value: unknown, type: number): string => {
  if (type < 3) return `${type}:${String(value)}`;
  try {
    return `${type}:${JSON.stringify(value)}`;
  } catch {
    return `${type}:?`;
  }
};

/** The first segment of `a/b/c` (one leading or trailing slash allowed), else null. */
const pathStart = (value: string): string | null => {
  const start = value.startsWith("/") ? 1 : 0;
  const end = value.endsWith("/") ? value.length - 1 : value.length;
  const trimmed = value.slice(start, end);
  if (!trimmed.includes("/")) return null;
  const segments = trimmed.split("/");
  for (const segment of segments) {
    // `https://x` has an empty segment: a web address, not a path.
    if (segment.length === 0) return null;
  }
  return segments[0]!;
};

const bump = (counts: Map<string, number>, key: string): void => {
  counts.set(key, (counts.get(key) ?? 0) + 1);
};

/**
 * Read one node's value for one field into each of its tallies. `idKinds` maps every node
 * id in the Dataset to its kind.
 */
export const recordValue = (
  tallies: readonly FieldTally[],
  nodeId: string,
  value: unknown,
  idKinds: ReadonlyMap<string, string>,
): void => {
  const type = typeIndex(value);
  if (type < 0) return;
  const key = distinctKey(value, type);

  // What could be an id: the value itself, or each item of a list.
  const list = type === 3 ? (value as readonly unknown[]) : null;
  const itemCount = list ? list.length : 1;
  let candidates = 0;
  let isOwnId = false;
  const hitKinds: string[] = [];
  for (let index = 0; index < itemCount; index += 1) {
    const item = list ? list[index] : value;
    const itemType = typeIndex(item);
    if (itemType < 0) continue;
    if (itemType > 1) {
      candidates += 1;
      continue;
    }
    const id = String(item);
    if (id === nodeId) {
      // The node itself (a root marked by pointing at itself, a list that includes its own
      // node) says nothing about references to others: neither for nor against.
      if (list === null) isOwnId = true;
      continue;
    }
    candidates += 1;
    const kind = idKinds.get(id);
    if (kind !== undefined) hitKinds.push(kind);
  }

  const text = type === 0 ? (value as string) : null;
  const start = text === null ? null : pathStart(text);

  for (const tally of tallies) {
    tally.present += 1;
    tally.typeCounts[type] = (tally.typeCounts[type] ?? 0) + 1;
    const isNew = !tally.distinct.has(key);
    if (isNew) tally.distinct.add(key);
    if (isOwnId) tally.ownId += 1;
    tally.candidates += candidates;
    tally.hits += hitKinds.length;
    for (const kind of hitKinds) bump(tally.hitKinds, kind);
    if (text !== null) {
      tally.strings += 1;
      tally.stringLength += text.length;
      if (start !== null) {
        tally.pathLike += 1;
        if (isNew) bump(tally.pathStarts, start);
      }
    }
  }
};

/** The most common type; ties go to the earlier one in {@link TYPE_ORDER}. */
const dominantType = (tally: FieldTally): FieldType => {
  let best = 0;
  for (let index = 1; index < TYPE_ORDER.length; index += 1) {
    if ((tally.typeCounts[index] ?? 0) > (tally.typeCounts[best] ?? 0)) best = index;
  }
  return TYPE_ORDER[best]!;
};

/** The kind most hits point at; ties go to the name that sorts first. */
const topHitKind = (tally: FieldTally): string | undefined => {
  let best: string | undefined;
  let bestCount = 0;
  for (const [kind, count] of tally.hitKinds) {
    if (count > bestCount || (count === bestCount && best !== undefined && kind < best)) {
      best = kind;
      bestCount = count;
    }
  }
  return best;
};

const sharesAStart = (tally: FieldTally): boolean => {
  for (const count of tally.pathStarts.values()) if (count >= 2) return true;
  return false;
};

/** `part` is at least `percent`% of `whole`, in exact integer arithmetic. */
const atLeastPercent = (part: number, whole: number, percent: number): boolean =>
  part * 100 >= whole * percent;

const inferRole = (
  name: string,
  tally: FieldTally,
  type: FieldType,
  scopeCount: number,
  idsAreNumeric: boolean,
): FieldRole => {
  if (tally.ownId === scopeCount) return "id";
  if (tally.candidates > 0 && atLeastPercent(tally.hits, tally.candidates, REFERENCE_PERCENT)) {
    const reference =
      !idsAreNumeric ||
      nameSaysReference(name) ||
      tally.distinct.size > CATEGORY_MAX_DISTINCT;
    return reference ? "reference" : "category";
  }
  if (type === "string" && LABEL_NAME.test(name)) return "label";
  if (
    type === "string" &&
    atLeastPercent(tally.pathLike, tally.strings, PATH_PERCENT) &&
    sharesAStart(tally)
  ) {
    return "path";
  }
  const distinct = tally.distinct.size;
  if (
    (type === "string" || type === "number" || type === "boolean") &&
    distinct <= CATEGORY_MAX_DISTINCT &&
    distinct * 100 <= scopeCount * CATEGORY_MAX_PERCENT
  ) {
    return "category";
  }
  if (type === "string" && tally.stringLength >= TEXT_MEAN_LENGTH * tally.strings) return "text";
  if (type === "number") return "number";
  return "other";
};

/**
 * Profiles for one scope's tallies, by name; fields that never have a value are left out.
 * `idsAreNumeric`: every node id in the Dataset is a whole number.
 */
export const profileFields = (
  tallies: ReadonlyMap<string, FieldTally>,
  scopeCount: number,
  roleHints: Readonly<Record<string, FieldRole>> | undefined,
  idsAreNumeric: boolean,
): FieldProfile[] => {
  const profiles: FieldProfile[] = [];
  const names = [...tallies.keys()].sort(byName);
  for (const name of names) {
    const tally = tallies.get(name)!;
    if (tally.present === 0) continue;
    const type = dominantType(tally);
    const hinted =
      roleHints && Object.prototype.hasOwnProperty.call(roleHints, name)
        ? roleHints[name]
        : undefined;
    const role = hinted ?? inferRole(name, tally, type, scopeCount, idsAreNumeric);
    const references = role === "reference" ? topHitKind(tally) : undefined;
    profiles.push({
      name,
      type,
      distinct: tally.distinct.size,
      nullRate: (scopeCount - tally.present) / scopeCount,
      role,
      ...(references !== undefined ? { references } : {}),
    });
  }
  return profiles;
};
