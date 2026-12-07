import { byName, nameWords } from "../blueprint/names";

/**
 * Field detection for node-link files that are not Graphify (#132). Such a file says nothing
 * about which field is the id, the label or a link's kind, so they are worked out from the
 * data; every other field is kept, flattened. Pure: a detector that finds nothing returns
 * `null`, and the parser turns that into its user-facing error.
 */

export type RawRecord = Record<string, unknown>;

export const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A usable id: a non-empty string or a finite number, stringified. */
export const toId = (value: unknown): string | null => {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
};

/** An endpoint is an id, or an object carrying one (`{ id }`). */
export const toEndpointId = (value: unknown): string | null =>
  isRecord(value) ? toId(value.id) : toId(value);

export const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

/** A link's ends; older Graphify writers stash the true direction in `_src`/`_tgt`. */
export const linkEnds = (record: RawRecord): { source: string | null; target: string | null } => ({
  source: toEndpointId(record._src) ?? toEndpointId(record.source),
  target: toEndpointId(record._tgt) ?? toEndpointId(record.target),
});

export const ENDPOINT_FIELDS: ReadonlySet<string> = new Set(["source", "target", "_src", "_tgt"]);

/** Share of nodes (or link ends) a detected field must cover. */
const COVER_PERCENT = 90;
/** A link field with more distinct values than this is metadata, not a kind. */
const EDGE_KIND_MAX_VALUES = 12;

const covers = (part: number, whole: number): boolean => part * 100 >= whole * COVER_PERCENT;

const ID_WORDS = new Set(["id", "ids", "uid", "uuid", "guid", "key", "index", "idx"]);
const idLike = (name: string): boolean => nameWords(name).some((word) => ID_WORDS.has(word));

/** An id-like name first, then the shorter name, then plain name order. */
const byIdPreference = (a: string, b: string): number =>
  Number(idLike(b)) - Number(idLike(a)) || a.length - b.length || byName(a, b);

interface IdTally {
  name: string;
  present: number;
  values: Set<string>;
  /** No two nodes share a value. */
  unique: boolean;
}

const tallyIds = (nodes: readonly RawRecord[]): IdTally[] => {
  const tallies = new Map<string, IdTally>();
  for (const record of nodes) {
    for (const name of Object.keys(record)) {
      const id = toId(record[name]);
      if (id === null) continue;
      let tally = tallies.get(name);
      if (!tally) {
        tally = { name, present: 0, values: new Set(), unique: true };
        tallies.set(name, tally);
      }
      tally.present += 1;
      if (tally.values.has(id)) tally.unique = false;
      else tally.values.add(id);
    }
  }
  return [...tallies.values()];
};

export type IdFieldDetection =
  | { field: string }
  /** `no-match`: no field matches the links' ends; `no-unique`: no field tells nodes apart. */
  | { field: null; reason: "no-match" | "no-unique" };

/**
 * The node id field.
 * - `id` wins when 90% of nodes have one, unless the links never use it and another field
 *   matches them.
 * - Otherwise the field whose values differ on every node and match 90% of the links' ends
 *   (compared as text). Ties go to the better match, then an id-like name, then the shorter
 *   name.
 * - A file with no links takes any field that differs on every node.
 */
export const detectIdField = (
  nodes: readonly RawRecord[],
  links: readonly RawRecord[],
): IdFieldDetection => {
  if (nodes.length === 0) return { field: "id" };
  const tallies = tallyIds(nodes);
  const common = (tally: IdTally) => covers(tally.present, nodes.length);
  const idTally = tallies.find((tally) => tally.name === "id");
  const idCommon = idTally !== undefined && common(idTally);

  const ends: string[] = [];
  for (const record of links) {
    const { source, target } = linkEnds(record);
    if (source !== null) ends.push(source);
    if (target !== null) ends.push(target);
  }
  if (ends.length === 0) {
    if (idCommon) return { field: "id" };
    const distinct = tallies.filter((tally) => tally.unique && common(tally));
    const best = distinct.map((tally) => tally.name).sort(byIdPreference)[0];
    return best ? { field: best } : { field: null, reason: "no-unique" };
  }

  const matches = (tally: IdTally) => ends.filter((end) => tally.values.has(end)).length;
  const matching = tallies
    .filter((tally) => tally.unique && common(tally))
    .map((tally) => ({ name: tally.name, hits: matches(tally) }))
    .filter((entry) => covers(entry.hits, ends.length));
  if (idCommon && (covers(matches(idTally), ends.length) || matching.length === 0)) {
    return { field: "id" };
  }
  matching.sort((a, b) => b.hits - a.hits || byIdPreference(a.name, b.name));
  const best = matching[0];
  return best ? { field: best.name } : { field: null, reason: "no-match" };
};

/** Fields that name a node outright. */
const LABEL_FIELDS = ["label", "name", "title"] as const;
const NAME_WORDS = new Set(["name", "label", "title"]);
const nameLike = (name: string): boolean => nameWords(name).some((word) => NAME_WORDS.has(word));
const letterShare = (text: string): number => {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return text.length === 0 ? 0 : letters / text.length;
};

/**
 * The node label field: `label`, `name` or `title` when nodes have one; otherwise the text
 * field whose values mostly differ (more than half), preferring a name-like field name, then
 * more distinct values, then more letters. Never the id field.
 */
export const detectLabelField = (nodes: readonly RawRecord[], idField: string): string | null => {
  const has = (field: string) =>
    nodes.some((record) => record[field] !== undefined && record[field] !== null);
  const named = LABEL_FIELDS.find((field) => field !== idField && has(field));
  if (named) return named;

  const texts = new Map<string, { count: number; distinct: Set<string>; letters: number }>();
  for (const record of nodes) {
    for (const name of Object.keys(record)) {
      const text = nonEmptyString(record[name]);
      if (name === idField || text === undefined) continue;
      let entry = texts.get(name);
      if (!entry) {
        entry = { count: 0, distinct: new Set(), letters: 0 };
        texts.set(name, entry);
      }
      entry.count += 1;
      entry.distinct.add(text);
      entry.letters += letterShare(text);
    }
  }
  const candidates = [...texts.entries()]
    .filter(([, entry]) => entry.count * 2 > nodes.length && entry.distinct.size * 2 > entry.count)
    .map(([name, entry]) => ({
      name,
      nameLike: nameLike(name),
      distinct: entry.distinct.size,
      letters: entry.letters / entry.count,
    }));
  candidates.sort(
    (a, b) =>
      Number(b.nameLike) - Number(a.nameLike) ||
      b.distinct - a.distinct ||
      b.letters - a.letters ||
      a.name.length - b.name.length ||
      byName(a.name, b.name),
  );
  return candidates[0]?.name ?? null;
};

/** A part and the assembly it sits in, from a CAD `part^assembly` name. */
export interface PartName {
  label: string;
  assembly?: string;
}

/**
 * Split CAD `part^assembly` names when at least half the names have a `^`. The label is the
 * text before `^` (less trailing `_`), and the assembly the text after it, less the trailing
 * `_`-separated words every assembly shares (`Drive_Bike_Standard` -> `Drive`). An assembly
 * that stripping would empty stays whole, and a single assembly is never stripped.
 * Returns `null` when the names are not split.
 */
export const splitPartNames = (names: readonly (string | undefined)[]): (PartName | null)[] | null => {
  const present = names.filter((name): name is string => name !== undefined);
  const withCaret = present.filter((name) => name.includes("^")).length;
  if (present.length === 0 || withCaret * 2 < present.length) return null;

  const parts = names.map((name) => {
    if (name === undefined) return null;
    const at = name.indexOf("^");
    if (at < 0) return { label: name, raw: undefined };
    const label = name.slice(0, at).replace(/[_\s]+$/u, "");
    return { label: label.length > 0 ? label : name, raw: name.slice(at + 1) };
  });
  const raws = [...new Set(parts.flatMap((part) => (part?.raw === undefined ? [] : [part.raw])))];
  const words = raws.map((raw) => raw.split("_"));
  let shared = 0;
  if (raws.length > 1) {
    const shortest = Math.min(...words.map((list) => list.length));
    while (
      shared < shortest &&
      words.every((list) => list[list.length - 1 - shared] === words[0]![words[0]!.length - 1 - shared])
    ) {
      shared += 1;
    }
  }
  const stripped = new Map(
    raws.map((raw, index) => {
      const kept = words[index]!.slice(0, words[index]!.length - shared).join("_");
      return [raw, kept.length > 0 ? kept : raw] as const;
    }),
  );
  return parts.map((part) => {
    if (part === null) return null;
    return part.raw === undefined
      ? { label: part.label }
      : { label: part.label, assembly: stripped.get(part.raw)! };
  });
};

/**
 * The link kind field: `relation` or `type` when links have one; otherwise a text field on
 * 90% of links with at most 12 values that repeat (a field that differs on every link, or has
 * an id-like name, is an id), preferring a kind-like name, then fewer values.
 */
const KIND_WORDS = new Set(["type", "kind", "relation", "category", "class"]);
export const detectEdgeKindField = (links: readonly RawRecord[]): string | null => {
  const has = (field: string) =>
    links.some((record) => record[field] !== undefined && record[field] !== null);
  if (has("relation")) return "relation";
  if (has("type")) return "type";
  const texts = new Map<string, { count: number; distinct: Set<string> }>();
  for (const record of links) {
    for (const name of Object.keys(record)) {
      const text = nonEmptyString(record[name]);
      if (ENDPOINT_FIELDS.has(name) || text === undefined) continue;
      let entry = texts.get(name);
      if (!entry) {
        entry = { count: 0, distinct: new Set() };
        texts.set(name, entry);
      }
      entry.count += 1;
      entry.distinct.add(text);
    }
  }
  const kindLike = (name: string) => nameWords(name).some((word) => KIND_WORDS.has(word));
  const candidates = [...texts.entries()]
    .filter(
      ([name, entry]) =>
        !idLike(name) &&
        covers(entry.count, links.length) &&
        entry.distinct.size <= EDGE_KIND_MAX_VALUES &&
        (entry.distinct.size < entry.count || kindLike(name)),
    )
    .map(([name, entry]) => ({ name, kindLike: kindLike(name), distinct: entry.distinct.size }));
  candidates.sort(
    (a, b) =>
      Number(b.kindLike) - Number(a.kindLike) ||
      a.distinct - b.distinct ||
      a.name.length - b.name.length ||
      byName(a.name, b.name),
  );
  return candidates[0]?.name ?? null;
};

/**
 * The file's own link id field: an id-like field on every link whose values differ on every
 * link and are never a node's id. `null` when there is none, so links get made-up ids.
 */
export const detectEdgeIdField = (
  links: readonly RawRecord[],
  nodeIds: ReadonlySet<string>,
): string | null => {
  if (links.length === 0) return null;
  const candidates = Object.keys(links[0]!).filter(
    (name) => !ENDPOINT_FIELDS.has(name) && idLike(name),
  );
  const usable = candidates.filter((name) => {
    const seen = new Set<string>();
    for (const record of links) {
      const id = toId(record[name]);
      if (id === null || seen.has(id) || nodeIds.has(id)) return false;
      seen.add(id);
    }
    return true;
  });
  usable.sort((a, b) => Number(b === "id") - Number(a === "id") || a.length - b.length || byName(a, b));
  return usable[0] ?? null;
};

export type Position = [number, number, number];

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** `[x, y]`, `[x, y, z]` or `{ x, y, z? }` (any case) as `[x, y, z]`; 2D sits at z = 0. */
const readPosition = (value: unknown): Position | null => {
  if (Array.isArray(value)) {
    if ((value.length === 2 || value.length === 3) && value.every(finite)) {
      return [value[0], value[1], value[2] ?? 0];
    }
    return null;
  }
  if (!isRecord(value)) return null;
  const axis = (name: string) => {
    const key = Object.keys(value).find((candidate) => candidate.toLowerCase() === name);
    return key === undefined ? undefined : value[key];
  };
  const [x, y, z] = [axis("x"), axis("y"), axis("z")];
  if (!finite(x) || !finite(y)) return null;
  return [x, y, finite(z) ? z : 0];
};

const POSITION_WORDS = new Set([
  "position",
  "pos",
  "centroid",
  "center",
  "centre",
  "location",
  "loc",
  "coords",
  "coordinates",
  "xyz",
  "point",
  "place",
]);
export const positionLike = (name: string): boolean =>
  nameWords(name).some((word) => POSITION_WORDS.has(word));

/** Where each node's position is read from, and the raw fields it replaces. */
export interface PositionSource {
  /** The Mapping's name for it: a field name, or `x,y` / `x,y,z` for fields on the node. */
  name: string;
  fields: readonly string[];
  read: (record: RawRecord) => Position | null;
}

/** Numeric `x` and `y` (and `z`) on the node itself. */
const onNode = (withZ: boolean) => (record: RawRecord) =>
  finite(record.x) && finite(record.y) && (!withZ || finite(record.z))
    ? ([record.x, record.y, withZ ? (record.z as number) : 0] as Position)
    : null;

/** The reader a Mapping's position name stands for: `x,y,z`, `x,y`, or a field. */
export const positionSourceNamed = (name: string): PositionSource =>
  name === "x,y,z"
    ? { name, fields: ["x", "y", "z"], read: onNode(true) }
    : name === "x,y"
      ? { name, fields: ["x", "y"], read: onNode(false) }
      : { name, fields: [name], read: (record: RawRecord) => readPosition(record[name]) };

/**
 * The reader for a Place read from several fields in turn (#189): each node takes its place from
 * the first that has one (a CAD export's `center_world`, else its metadata's `center`). Only the
 * first field gives way to `position` in a node's fields; the others stay fields of their own, so
 * each can be shown and corrected. `null` for no fields.
 */
export const positionSourceOf = (names: readonly string[]): PositionSource | null => {
  const [first, ...rest] = names;
  if (first === undefined) return null;
  const source = positionSourceNamed(first);
  if (rest.length === 0) return source;
  const sources = [source, ...rest.map(positionSourceNamed)];
  return {
    name: first,
    fields: source.fields,
    read: (record) => {
      for (const each of sources) {
        const position = each.read(record);
        if (position) return position;
      }
      return null;
    },
  };
};

/** A place the nodes could be read from: how many nodes it places, and whether it sets them apart. */
export interface PositionCandidate {
  source: PositionSource;
  placed: number;
  /** Some nodes sit at different places, not every node at the same one. */
  varies: boolean;
}

/**
 * Every place the nodes could be read from, in field order: a position-named field holding
 * `[x, y(, z)]` or `{ x, y(, z) }`, or numeric `x` and `y` (and `z`) on the node itself, present
 * on 90% of nodes (with `kindOf`, half of the nodes of the kinds that have it).
 */
export const positionCandidates = (
  nodes: readonly RawRecord[],
  kindOf?: (record: RawRecord) => string | undefined,
): PositionCandidate[] => {
  if (nodes.length === 0) return [];
  const covered = (placed: readonly RawRecord[]) => {
    if (!kindOf) return covers(placed.length, nodes.length);
    // Only the kinds that carry the field count (a part group has no centre of its own), and
    // half of them will do: a CAD export leaves out centres of parts made of several meshes.
    const kinds = new Set(placed.map(kindOf));
    const scope = nodes.filter((record) => kinds.has(kindOf(record)));
    return placed.length > 0 && placed.length * 2 >= scope.length;
  };
  const varies = (read: (record: RawRecord) => Position | null) => {
    const seen = new Set<string>();
    for (const record of nodes) {
      const position = read(record);
      if (position) seen.add(position.join(","));
      if (seen.size > 1) return true;
    }
    return false;
  };

  const sources: PositionSource[] = [
    ...[...new Set(nodes.flatMap((record) => Object.keys(record)))].filter(positionLike).map(positionSourceNamed),
    positionSourceNamed("x,y,z"),
    positionSourceNamed("x,y"),
  ];
  return sources.flatMap((source) => {
    const placed = nodes.filter((record) => source.read(record) !== null);
    return covered(placed) ? [{ source, placed: placed.length, varies: varies(source.read) }] : [];
  });
};

/**
 * The node position: the first place the nodes could be read from ({@link positionCandidates})
 * whose values differ, which wins over one that is the same on every node (an assembly's own
 * centre, say).
 */
export const detectPosition = (
  nodes: readonly RawRecord[],
  kindOf?: (record: RawRecord) => string | undefined,
): PositionSource | null => {
  const candidates = positionCandidates(nodes, kindOf);
  return (candidates.find((candidate) => candidate.varies) ?? candidates[0])?.source ?? null;
};

const plain = (value: unknown): boolean =>
  typeof value === "string" || typeof value === "boolean" || finite(value);

/**
 * Flatten one record into `out`: text, numbers and true/false as they are, nested objects as
 * `a_b_c`, lists of plain values as lists. Lists of anything else (objects, lists of points)
 * are left out and named in `dropped`; empty values and empty lists are left out silently,
 * except a top-level `null` in `keepNull`, kept in its place (a field a Mapping names).
 */
export const flattenFields = (
  record: RawRecord,
  skip: ReadonlySet<string>,
  out: RawRecord,
  dropped: Set<string>,
  keepNull?: ReadonlySet<string>,
): void => {
  const visit = (name: string, value: unknown) => {
    if (value === null || value === undefined) return;
    if (plain(value)) {
      out[name] = value;
    } else if (Array.isArray(value)) {
      if (value.length === 0) return;
      if (value.every(plain)) out[name] = value;
      else dropped.add(name);
    } else if (isRecord(value)) {
      for (const key of Object.keys(value)) visit(`${name}_${key}`, value[key]);
    }
  };
  for (const name of Object.keys(record)) {
    if (skip.has(name)) continue;
    if (record[name] === null && keepNull?.has(name)) out[name] = null;
    else visit(name, record[name]);
  }
};
