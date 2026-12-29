import {
  DIGEST_LIMITS,
  LOOKUP_LIMITS,
  MAX_NAME_CANDIDATES,
  type DigestField,
  type DigestGrouping,
  type LookupRequest,
  type LookupResult,
  type NameCandidate,
  type SceneDigest,
} from "@semantra/core/api";

/**
 * What the query planner is told about the Scene (spec: "Scene digest"), the nodes whose names
 * match a request's words, and the answers to the planner's lookups. Pure: the caller reads the
 * graph once (`readPlannerScene`) and hands the plain nodes in.
 */

export interface PlannerNode {
  id: string;
  label?: string | null;
  type?: string | null;
  properties?: Readonly<Record<string, unknown>> | null;
}

export interface PlannerScene {
  nodes: readonly PlannerNode[];
  /** Each link's relation. */
  edgeTypes: readonly (string | null | undefined)[];
  datasets: readonly { id: string; name: string }[];
  groupings: readonly DigestGrouping[];
  queries: SceneDigest["queries"];
  timelines: SceneDigest["timelines"];
  selected: number;
  /** Kinds the attached Dataset has and the Scene does not draw. */
  undrawnKinds?: readonly string[];
}

/** Property keys that are bookkeeping, not data a person asks about. */
const INTERNAL_FIELDS: ReadonlySet<string> = new Set([
  "sourceId",
  "datasetId",
  "x",
  "y",
  "z",
  "vx",
  "vy",
  "vz",
  "fx",
  "fy",
  "fz",
  "color",
  "size",
  "embedding",
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?(?:[+-]\d{2}:?\d{2})?)?$/;
const MAX_VALUE_CHARS = 40;

/** A scalar as the planner sees it, or null for no value (empty, an object, a list). */
const scalarOf = (raw: unknown): string | number | boolean | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
};

interface FieldTally {
  count: number;
  numbers: number;
  booleans: number;
  dates: number;
  kinds: Set<string>;
  values: Map<string, number>;
  min?: string | number;
  max?: string | number;
}

const better = (a: string | number | undefined, b: string | number, lower: boolean): string | number => {
  if (a === undefined) return b;
  if (typeof a === "number" && typeof b === "number") return lower ? Math.min(a, b) : Math.max(a, b);
  return lower ? (String(b) < String(a) ? b : a) : String(b) > String(a) ? b : a;
};

const fieldOf = (name: string, tally: FieldTally): DigestField => {
  const share = (n: number) => n / tally.count;
  const type: DigestField["type"] =
    share(tally.numbers) >= 0.9 ? "number" : share(tally.booleans) >= 0.9 ? "boolean" : share(tally.dates) >= 0.9 ? "date" : "string";
  const ordered = type === "number" || type === "date";
  return {
    name,
    kinds: [...tally.kinds].sort().slice(0, 10),
    count: tally.count,
    type,
    ...(ordered && tally.min !== undefined && tally.max !== undefined
      ? { min: String(tally.min), max: String(tally.max) }
      : {}),
    distinct: tally.values.size,
    // The commonest of values that are nearly all different say nothing, and cost the most.
    ...(type === "boolean" || (type === "string" && (tally.values.size <= DIGEST_LIMITS.topValues || tally.values.size < tally.count / 3))
      ? {
          top: [...tally.values]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, DIGEST_LIMITS.topValues)
            .map(([value, count]) => ({ value: value.slice(0, MAX_VALUE_CHARS), count })),
        }
      : {}),
  };
};

const countsOf = (names: Iterable<string | null | undefined>, limit: number) => {
  const counts = new Map<string, number>();
  for (const name of names) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
};

export const buildSceneDigest = (scene: PlannerScene): SceneDigest => {
  const tallies = new Map<string, FieldTally>();
  for (const node of scene.nodes) {
    if (!node.properties) continue;
    for (const [name, raw] of Object.entries(node.properties)) {
      if (INTERNAL_FIELDS.has(name) || name.startsWith("_")) continue;
      const value = scalarOf(raw);
      if (value === null) continue;
      let tally = tallies.get(name);
      if (!tally) {
        tally = { count: 0, numbers: 0, booleans: 0, dates: 0, kinds: new Set(), values: new Map() };
        tallies.set(name, tally);
      }
      tally.count += 1;
      if (node.type) tally.kinds.add(node.type);
      const text = String(value);
      tally.values.set(text, (tally.values.get(text) ?? 0) + 1);
      if (typeof value === "number") {
        tally.numbers += 1;
        tally.min = better(tally.min, value, true);
        tally.max = better(tally.max, value, false);
      } else if (typeof value === "boolean") {
        tally.booleans += 1;
      } else if (ISO_DATE_RE.test(value)) {
        tally.dates += 1;
        tally.min = better(tally.min, value, true);
        tally.max = better(tally.max, value, false);
      }
    }
  }

  const fields = [...tallies]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .slice(0, DIGEST_LIMITS.fields - 1)
    .map(([name, tally]) => fieldOf(name, tally));
  // A node's name is no property, but `where label ~ …` filters on it all the same.
  const labelled = scene.nodes.filter((node) => node.label);
  if (labelled.length > 0 && !tallies.has("label")) {
    fields.unshift({
      name: "label",
      kinds: [],
      count: labelled.length,
      type: "string",
      distinct: new Set(labelled.map((node) => node.label)).size,
    });
  }

  return {
    datasets: scene.datasets.slice(0, DIGEST_LIMITS.datasets).map(({ id, name }) => ({ id, name })),
    kinds: countsOf(
      scene.nodes.map((node) => node.type),
      DIGEST_LIMITS.kinds
    ),
    edgeTypes: countsOf(scene.edgeTypes, DIGEST_LIMITS.edgeTypes),
    fields,
    groupings: scene.groupings.slice(0, DIGEST_LIMITS.groupings).map((grouping) => ({
      ...grouping,
      groups: grouping.groups.slice(0, DIGEST_LIMITS.groups),
    })),
    queries: scene.queries.slice(0, DIGEST_LIMITS.queries),
    timelines: scene.timelines.slice(0, DIGEST_LIMITS.timelines),
    selected: scene.selected,
    ...(scene.undrawnKinds?.length ? { undrawnKinds: scene.undrawnKinds.slice(0, DIGEST_LIMITS.kinds) } : {}),
  };
};

// ── Names ───────────────────────────────────────────────────────────────────────────────────

const STOPWORDS: ReadonlySet<string> = new Set(
  (
    "the and for with each every all any make show hide highlight dim label attract only just " +
    "that this these those from into onto than then them they their what which who whom whose " +
    "where when how not but are was were has have had been being its it's out off over under by " +
    "per one two timeline graph node nodes link links group groups grow grows growing iteratively " +
    "order ordered sort sorted color colour everything something nothing other others more most less " +
    "do does did is am an at be by if in it me my no of on or so to up us we you your about why can could should would will " +
    "connect connects connected connection related relate relates between important matter matters main top key ticket tickets note notes"
  ).split(" ")
);

export const wordsOf = (text: string): string[] =>
  [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}_.#-]+/u))].filter(
    (word) => word.length >= 2 && !STOPWORDS.has(word)
  );

const MATCHES_PER_WORD = 5;

/** "sb hub" and "sb-hub" are one name to a person. */
export const spokenName = (name: string): string => name.toLowerCase().replace(/[-_\s]+/g, " ").trim();

/**
 * Nodes whose names match words of the request, best first: a name the request says in full, then per
 * word a whole-name match, a name starting with the word, one with a word that does, and for longer
 * words one containing it. Words that name a kind or a field are skipped
 * ("issues" asks for a kind, not for nodes called Issue). At most {@link MAX_NAME_CANDIDATES}.
 */
export const nameCandidates = (
  prompt: string,
  nodes: readonly PlannerNode[],
  vocabulary: { kinds: readonly string[]; fields: readonly string[] }
): NameCandidate[] => {
  const known = new Set(
    [...vocabulary.kinds, ...vocabulary.fields].flatMap((name) => {
      const lower = name.toLowerCase();
      return [lower, `${lower}s`, `${lower}es`];
    })
  );
  const words = wordsOf(prompt).filter((word) => !known.has(word));
  if (words.length === 0) return [];
  const found = new Map<string, NameCandidate>();
  const add = (node: PlannerNode) => {
    if (found.size < MAX_NAME_CANDIDATES) found.set(node.id, { id: node.id, label: node.label ?? node.id, ...(node.type ? { kind: node.type } : {}) });
  };
  const said = ` ${spokenName(prompt).replace(/[^\p{L}\p{N}_.#/ -]+/gu, " ").replace(/\s+/g, " ").trim()} `;
  // Two words or more: one word is what the loop below finds.
  for (const node of nodes) {
    const name = spokenName(node.label ?? "");
    if (name.includes(" ") && said.includes(` ${name} `)) add(node);
  }
  for (const word of words) {
    const ranked: Array<{ node: PlannerNode; rank: number }> = [];
    for (const node of nodes) {
      const label = node.label?.toLowerCase();
      if (!label) continue;
      const at = label.indexOf(word);
      if (at < 0) continue;
      const startsWord = at === 0 || !/[\p{L}\p{N}]/u.test(label[at - 1]) || new RegExp(`[^\\p{L}\\p{N}]${word.replace(/[^\p{L}\p{N}]/gu, "\\$&")}`, "u").test(label);
      // "ask" is not in "task", nor "sb" in "usb".
      if (!startsWord && word.length <= 4) continue;
      ranked.push({ node, rank: label === word ? 0 : at === 0 ? 1 : startsWord ? 2 : 3 });
    }
    ranked.sort((a, b) => a.rank - b.rank || (a.node.label ?? "").length - (b.node.label ?? "").length);
    for (const { node } of ranked.slice(0, MATCHES_PER_WORD)) add(node);
  }
  return [...found.values()];
};

// ── Lookups ─────────────────────────────────────────────────────────────────────────────────

const ofKind = (node: PlannerNode, kind: string | undefined): boolean =>
  kind === undefined || node.type?.toLowerCase() === kind.toLowerCase();

export const answerLookup = (request: LookupRequest, nodes: readonly PlannerNode[]): LookupResult => {
  if (request.tool === "find_nodes") {
    const text = request.text.toLowerCase();
    const hits = nodes
      .filter((node) => ofKind(node, request.kind) && node.label?.toLowerCase().includes(text))
      .sort((a, b) => (a.label ?? "").length - (b.label ?? "").length)
      .slice(0, Math.min(request.limit, LOOKUP_LIMITS.nodes));
    return {
      id: request.id,
      nodes: hits.map((node) => ({ id: node.id, label: node.label ?? node.id, ...(node.type ? { kind: node.type } : {}) })),
    };
  }
  const counts = new Map<string, number>();
  for (const node of nodes) {
    if (!ofKind(node, request.kind)) continue;
    const value = scalarOf(node.properties?.[request.field]);
    if (value === null) continue;
    const text = String(value).slice(0, MAX_VALUE_CHARS);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return {
    id: request.id,
    values: [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, Math.min(request.limit, LOOKUP_LIMITS.values))
      .map(([value, count]) => ({ value, count })),
  };
};
