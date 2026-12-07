import { splitIntoBands, type BandPlan } from "./groupingBands";
import {
  directoryLevels,
  fieldValue,
  scalarValue,
  type GroupingGraphInput,
  type GroupingNodeInput,
} from "./groupingGraphInput";
import { detectPathField } from "./groupingVocabulary";

import {
  groupingAlgorithmAvailable,
  groupingAlgorithmWord,
  groupingCharacter,
  groupingKeyCharacter,
  isBandCount,
  keyBands,
  type GroupingAlgorithm,
  type GroupingCharacter,
  type GroupingKey,
  type GroupTone,
} from "@/entities/query/model/grouping";
import { MAX_ORDER_STEPS, readField, stepIndexOf, stepLabel, timelineThresholds } from "@/entities/query/model/orderSteps";
import type { GraphFactValue } from "@/features/graph-facts/graphFacts";
import { deriveHierarchy } from "@/features/scene/graph/simulation/lib/hierarchy/deriveHierarchy";
import { assertNever } from "@/shared/lib/assertNever";

export type { GroupingGraphInput, GroupingLinkInput, GroupingNodeInput } from "./groupingGraphInput";

/**
 * Grouping membership (#123): which Groups a Grouping's keys make, and each node's path through
 * them. Pure and deterministic: the same graph (in any order) and keys give the same Groups,
 * ids, labels and order.
 *
 * - `field`: one Group per value. A numeric value (an id such as `community`) is per Dataset;
 *   a companion `<field>_name` names it (`community_name`), else it is unnamed.
 * - `folder`: one Group per directory, nested by level (`src`, then `src/services`); files at
 *   the top of the tree share "top level". Folders come from `deriveHierarchy`.
 * - `relation`: the containment tree of that relation (`deriveHierarchy` again): one Group per
 *   container, named after it, holding the container and everything under it.
 * - `algorithm` (#126): the clusters `louvain` or `components` finds, named after their
 *   best-linked member, or `k-core`'s shells ("core 3"), densest first. The result comes from
 *   `options.algorithm` (computed off the main thread, `groupingAlgorithmResults.ts`); a node
 *   alone in its cluster, or with no links at all, is not in a found Group.
 * - `number` (#211): Bands of a node field's number (`groupingBands.ts`). A node with no value
 *   for the field sits in its own Group, "no value".
 * - A Graph fact (#216), by its own keys, its values from `options.fact`: a number in Bands (a
 *   `number` key over `{ of: "fact" }`), yes or no in two Groups, `yes` and `no` (a `fact` key). A
 *   node the fact says nothing of is in no Group.
 * - `queries`: one Group per console query line (`options.queryLines`, in list order), id
 *   `query:<line id>`; a node is in the newest line (the last in list order) whose result holds
 *   it, else in "In no query".
 * - `order`: one Group per step of an ordered field, in step order (`orderSegments`), a node with
 *   no value in "no value" last.
 * A number's, a yes or no Graph fact's, a query line's and a step's Groups never fold into
 * "other", however small, and each Band Group carries its place on its key's colour ramp (`tone`).
 *
 * Keys nest with `then`: a node's path is its first key's Groups, then its second key's inside
 * the innermost of those, and so on; a node without a value for a later key stops there, and a
 * node without one for the first key is in no Group. Owner rulings on #122: an unnamed Group is
 * named after its best-linked member ("Around main.ts"), and Groups under 3 nodes fold into
 * "other in <parent>" ("other" at the top).
 */

export interface GroupingGroup {
  /** Stable across recomputes for the same key values, so colours don't reshuffle. */
  id: string;
  label: string;
  /** 0 for the outermost Groups. */
  level: number;
  parentId: string | null;
  /** Nodes whose path passes through this Group, its sub-Groups' included. */
  memberCount: number;
  /** Which key (index into the Grouping's keys) made this Group. */
  keyIndex: number;
  /** Category Groups hide only their territory; structural ones hide their members too. */
  character: GroupingCharacter;
  /** An "other" Group gathering sub-Groups under the size floor. */
  other: boolean;
  /**
   * A Band Group's place on its key's colour ramp (#211): territories and the Legend colour it
   * from the ramp, not the category palette. Absent on every other Group.
   */
  tone?: GroupTone;
}

export interface GroupingMembership {
  /** Parents before their children; siblings largest first, "other" last. */
  groups: GroupingGroup[];
  /** Node id to its Group ids, outermost first. A node in no Group is absent. */
  membership: ReadonlyMap<string, readonly string[]>;
  character: GroupingCharacter | "mixed";
  /** Why the Grouping can't run here, in plain words. No Groups then. */
  unavailable?: string;
  /**
   * An algorithm key's result (#126) is still on its way for this graph: `"first"` before any
   * result (none of its Groups yet), `"refresh"` while the last graph's result stands in.
   * Absent when every result answers the graph as it is.
   */
  pending?: "first" | "refresh";
}

/** An algorithm's answer as membership reads it (`groupingAlgorithmResults.ts` gives one). */
export interface GroupingAlgorithmValues {
  /** Node id to its cluster, or its core number for `k-core`; null before the first result. */
  values: ReadonlyMap<string, number> | null;
  /** Whether the values answer the graph as it is now. */
  current: boolean;
  /** Why it failed on this graph, when it did. */
  error?: string;
}

export interface GroupingMembershipOptions {
  /** Node ids the Grouping applies to; absent means every node. */
  scope?: ReadonlySet<string>;
  /** The path field `folder` reads; absent means detect it (`source_file` for Graphify). */
  pathField?: string | null;
  /**
   * An algorithm's result on the Grouping's graph (its scope's part when scoped). Called at most
   * once per algorithm, and only when a key needs it; absent means no algorithm can run here.
   */
  algorithm?: (algorithm: GroupingAlgorithm) => GroupingAlgorithmValues;
  /** Sibling Groups smaller than this fold into "other". Default 3 (owner ruling, #122). */
  minGroupSize?: number;
  /**
   * A Graph fact's value on each node (#216; `GraphFacts.valuesOf`). Called at most once per fact,
   * and only for a fact a key names, so a Grouping with none works no fact out; absent means no
   * node has any.
   */
  fact?: (name: string) => ReadonlyMap<string, GraphFactValue>;
  /**
   * A person's query lines with their results, in list order (a `queries` key's Groups).
   * Called at most once, and only when a key needs it; absent means no line holds any node.
   */
  queryLines?: () => readonly GroupingQueryLine[];
}

/**
 * One console query line as a Group: the plain data membership needs (`activeGroupings.ts` reads
 * them from the query store), so nothing here knows the query store or its results.
 */
export interface GroupingQueryLine {
  /** The query's id: the Group id is `query:<id>`, stable while the line exists. */
  id: string;
  /** The line's handle, else its text. */
  label: string;
  /** The line's result: the nodes it holds. */
  nodes: ReadonlySet<string>;
}

const DEFAULT_MIN_GROUP_SIZE = 3;

type Naming =
  | { kind: "fixed"; label: string }
  /** A companion name field, falling back to the value itself or, for an id, the best-linked member. */
  | { kind: "named-by"; nameField: string; fallback: string | null }
  | { kind: "unnamed" };

interface Segment {
  /** This level's own part of the Group id. */
  part: string;
  naming: Naming;
  /** Sorts siblings before their size does, lowest first (k-core's densest shell); default 0. */
  rank?: number;
  /** A Band's place on its ramp. */
  tone?: GroupTone;
}

type SegmentsOf = (node: GroupingNodeInput) => Segment[];

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Named constructor for a nested Group id (rule 10): the parent's id, then this level's part. */
const nestedGroupId = (parentId: string | null, part: string): string =>
  parentId === null ? part : `${parentId}|${part}`;

const otherGroupId = (parentId: string | null, keyIndex: number): string =>
  nestedGroupId(parentId, `other:${keyIndex}`);

const isNumeric = (value: string): boolean => value.trim() !== "" && Number.isFinite(Number(value));

/** A category field's Group key on each node, and whether the field is id-like. */
export interface FieldGroupKeys {
  /** Every value is a number, like Graphify's community. */
  idLike: boolean;
  /** The node's value, within its Dataset when the field is id-like; null for no value. */
  keyOf: (node: GroupingNodeInput) => string | null;
}

/**
 * Which Group a category field's value puts each node in (`field` keys, and the Cluster preset's
 * default category, #119). An id-like field means nothing across Datasets: community 1 of one
 * import is not community 1 of another, so its key carries the Dataset.
 */
export const fieldGroupKeys = (nodes: readonly GroupingNodeInput[], field: string): FieldGroupKeys => {
  const values = nodes.map((node) => fieldValue(node, field)).filter((v): v is string => v !== null);
  const idLike = values.length > 0 && values.every(isNumeric);
  return {
    idLike,
    keyOf: (node) => {
      const value = fieldValue(node, field);
      if (value === null) return null;
      return idLike && node.sourceId ? `${value}@${node.sourceId}` : value;
    },
  };
};

const fieldSegments = (nodes: readonly GroupingNodeInput[], field: string): SegmentsOf => {
  const { idLike, keyOf } = fieldGroupKeys(nodes, field);
  const nameField = `${field}_name`;
  const named = nodes.some((node) => scalarValue(node.properties?.[nameField]) !== null);
  return (node) => {
    const key = keyOf(node);
    if (key === null) return [];
    // Not id-like, the key is the value itself.
    const fallback = idLike ? null : key;
    const naming: Naming = named
      ? { kind: "named-by", nameField, fallback }
      : fallback !== null
        ? { kind: "fixed", label: fallback }
        : { kind: "unnamed" };
    return [{ part: `field:${field}=${key}`, naming }];
  };
};

const TOP_LEVEL_LABEL = "top level";

const folderSegments = (input: GroupingGraphInput, pathField: string | null): SegmentsOf => {
  if (!pathField) return () => [];
  const hierarchy = deriveHierarchy(input.nodes, [], { pathField });
  return (node) => {
    if (directoryLevels(node, pathField) === null) return [];
    // Walk up from the node: its file node (if any), then the folder anchors to the root.
    const folders: Segment[] = [];
    let current = hierarchy.parentOf.get(node.id);
    while (current !== undefined && current !== hierarchy.rootId) {
      const anchor = hierarchy.anchors.get(current);
      if (anchor?.kind === "folder") {
        folders.push({ part: `folder:${anchor.path ?? anchor.label}`, naming: { kind: "fixed", label: anchor.label } });
      }
      current = hierarchy.parentOf.get(current);
    }
    if (folders.length === 0) return [{ part: "folder:", naming: { kind: "fixed", label: TOP_LEVEL_LABEL } }];
    return folders.reverse();
  };
};

const relationSegments = (input: GroupingGraphInput, relation: string): SegmentsOf => {
  const links = input.links.filter((link) => scalarValue(link.type) === relation);
  const hierarchy = deriveHierarchy(input.nodes, links, { containmentRelations: [relation] });
  const labelOf = new Map(input.nodes.map((node) => [String(node.id), node.label ?? String(node.id)]));
  const isNode = (id: string) => labelOf.has(id) && !hierarchy.anchors.has(id);
  const containers = new Set<string>();
  for (const [parent, children] of hierarchy.childrenOf) {
    if (isNode(parent) && children.some(isNode)) containers.add(parent);
  }
  const segmentFor = (id: string): Segment => ({
    part: `relation:${relation}:${id}`,
    naming: { kind: "fixed", label: labelOf.get(id) ?? id },
  });
  return (node) => {
    const chain: Segment[] = containers.has(node.id) ? [segmentFor(node.id)] : [];
    let current = hierarchy.parentOf.get(node.id);
    while (current !== undefined && isNode(current)) {
      chain.push(segmentFor(current));
      current = hierarchy.parentOf.get(current);
    }
    return chain.reverse();
  };
};

/** The Group of the nodes with no value for a field's number. */
export const NO_VALUE_LABEL = "no value";

/**
 * Bands of one number: each node's value (`valueOf`, null for none), split over the values of the
 * nodes the Grouping applies to, so the same Band means the same range under every parent. A node
 * with no value sits in its own Group, or in none (`noValue`). Ids carry `prefix`, the Band's
 * index and the split, so two numbers side by side never share a Group.
 */
const bandSegments = (
  nodes: readonly GroupingNodeInput[],
  scope: ReadonlySet<string> | undefined,
  prefix: string,
  plan: BandPlan,
  valueOf: (node: GroupingNodeInput) => number | null,
  noValue: "own-group" | "no-group",
): SegmentsOf => {
  const values = new Map<string, number>();
  for (const node of nodes) {
    if (scope && !scope.has(node.id)) continue;
    const value = valueOf(node);
    if (value !== null && Number.isFinite(value)) values.set(node.id, value);
  }
  const split = splitIntoBands([...values.values()], plan);
  const how = `of${plan.count}${plan.method === "equal-counts" ? "q" : ""}:`;
  const segments: Segment[] = split.bands.map((band) => ({
    part: `${prefix}=${how}${band.index}`,
    naming: { kind: "fixed", label: band.label },
    rank: band.index,
    tone: band.tone,
  }));
  const none: Segment = {
    part: `${prefix}=none`,
    naming: { kind: "fixed", label: NO_VALUE_LABEL },
    rank: split.bands.length,
    tone: { ramp: "neutral" },
  };
  return (node) => {
    const value = values.get(node.id);
    if (value === undefined) return noValue === "own-group" ? [none] : [];
    const index = split.bandOf(value);
    return index < 0 ? [] : [segments[index]!];
  };
};

/**
 * A number's Groups (#211): Bands of a field's number, or a number Graph fact's, over its values'
 * minimum to maximum, in one hue.
 */
const numberSegments = (
  key: Extract<GroupingKey, { kind: "number" }>,
  nodes: readonly GroupingNodeInput[],
  scope: ReadonlySet<string> | undefined,
  factOf: (name: string) => ReadonlyMap<string, GraphFactValue>,
): SegmentsOf => {
  const bands = keyBands(key)!;
  const { count } = bands;
  const { number } = key;
  if (number.of === "fact") {
    // A node the fact says nothing of is in no Group: it is not a node the fact is about.
    const values = factOf(number.fact);
    return bandSegments(
      nodes,
      scope,
      `fact:${number.fact}`,
      { count, method: bands.method },
      (node) => {
        const value = values.get(node.id);
        return typeof value === "number" ? value : null;
      },
      "no-group",
    );
  }
  return bandSegments(
    nodes,
    scope,
    `number:${number.field}`,
    { count, method: bands.method },
    (node) => {
      const value = fieldValue(node, number.field);
      return value === null ? null : Number(value);
    },
    "own-group",
  );
};

/**
 * A yes or no Graph fact's two Groups (#216), `yes` and `no`, or a category's, one per value in the
 * category's order (`rank`); a node the fact says nothing of is in none.
 */
const factSegments =
  (fact: string, values: ReadonlyMap<string, GraphFactValue>, categories: readonly string[] = []): SegmentsOf =>
  (node) => {
    const value = values.get(node.id);
    if (typeof value === "string") {
      return [{ part: `fact:${fact}=${value}`, naming: { kind: "fixed", label: value }, rank: categories.indexOf(value) }];
    }
    if (typeof value !== "boolean") return [];
    const word = value ? "yes" : "no";
    return [{ part: `fact:${fact}=${word}`, naming: { kind: "fixed", label: word } }];
  };

/** The Group of the nodes no query line's result holds. */
const NO_QUERY_LABEL = "In no query";

/**
 * A Grouping by query lines: a node is in the newest line (the last in list order) whose result
 * holds it, so a line added later takes its nodes from the earlier ones, like layers (a dataset's
 * load line holds every node, a condition added after it takes its own); else in "In no query", a
 * quiet Group (neutral) like a number's "no value". Siblings list in the lines' own order, "In no
 * query" last (`rank`).
 *
 * A line whose result holds every node of the input (within the scope), such as a dataset's load
 * line, is quiet too: painting it would wash the whole Scene in one hue. That is judged on the
 * line's result, not on its members after precedence, so a later condition taking some of its
 * nodes does not turn it back into a coloured Group.
 */
const queriesSegments = (
  lines: readonly GroupingQueryLine[],
  nodes: readonly GroupingNodeInput[],
  scope: ReadonlySet<string> | undefined
): SegmentsOf => {
  const inputIds = nodes.filter((node) => !scope || scope.has(node.id)).map((node) => node.id);
  const holdsEveryNode = (line: GroupingQueryLine): boolean =>
    inputIds.length > 0 && line.nodes.size >= inputIds.length && inputIds.every((id) => line.nodes.has(id));
  const segments: Segment[] = lines.map((line, index) => ({
    part: `query:${line.id}`,
    naming: { kind: "fixed", label: line.label },
    rank: index,
    ...(holdsEveryNode(line) ? { tone: { ramp: "neutral" as const } } : {}),
  }));
  const none: Segment = {
    part: "query:none",
    naming: { kind: "fixed", label: NO_QUERY_LABEL },
    rank: lines.length,
    tone: { ramp: "neutral" },
  };
  const newestLine = new Map<string, number>();
  lines.forEach((line, index) => {
    for (const id of line.nodes) newestLine.set(id, index);
  });
  return (node) => [segments[newestLine.get(node.id) ?? -1] ?? none];
};

/**
 * The steps of an ordered field as Groups: step k is the Timeline Block whose hide filter first
 * shows the node, found with the same thresholds and compare (`orderSteps.ts`), so the steps follow
 * the data with nothing stored. Ids follow the threshold, not the index; siblings sort in step
 * order (`rank`) on one hue, and a node with no value sits last in a neutral "no value" Group.
 */
const orderSegments = (
  key: Extract<GroupingKey, { kind: "order" }>,
  nodes: readonly GroupingNodeInput[],
  scope: ReadonlySet<string> | undefined,
): SegmentsOf => {
  // The value the hide filter reads (`readField`): the brain node's own attributes when the input carries them.
  const valueOf = (node: GroupingNodeInput) => scalarValue(readField(node.attributes ?? (node as unknown as Readonly<Record<string, unknown>>), key.field));
  const inScope = nodes.filter((node) => !scope || scope.has(node.id));
  const thresholds = timelineThresholds(inScope.map(valueOf), MAX_ORDER_STEPS, key.unit);
  const last = thresholds.values.length - 1;
  const steps: Segment[] = thresholds.values.map((value, index) => ({
    part: `order:${key.field}=${value}`,
    naming: { kind: "fixed", label: stepLabel({ orderBy: key.field, ...thresholds }, value, index) },
    rank: index,
    tone: { ramp: "one-hue", at: last === 0 ? 0 : index / last },
  }));
  const none: Segment = {
    part: `order:${key.field}=none`,
    naming: { kind: "fixed", label: NO_VALUE_LABEL },
    rank: steps.length,
    tone: { ramp: "neutral" },
  };
  return (node) => {
    const value = valueOf(node);
    if (value === null) return [none];
    const step = steps[stepIndexOf(thresholds.values, value)];
    return step ? [step] : [];
  };
};

/**
 * A number's Groups never fold into "other": their Groups are a short, closed list.
 * Nor do a yes or no Graph fact's two (#216), nor a query line's (each is a line the user made),
 * nor an ordered field's steps (a small step is still a step).
 */
const neverFolds = (key: GroupingKey): boolean =>
  key.kind === "number" || key.kind === "fact" || key.kind === "queries" || key.kind === "order";

/** Why a Band key cannot run, or null. */
const bandsProblem = (key: GroupingKey): string | null => {
  const bands = keyBands(key);
  return bands && !isBandCount(bands.count) ? "A number splits into 2 to 10 Bands." : null;
};

/**
 * The clusters `louvain` or `components` found: one Group per cluster, named after its
 * best-linked member.
 */
const clusterSegments = (
  algorithm: "louvain" | "components",
  nodes: readonly GroupingNodeInput[],
  assignments: ReadonlyMap<string, number>
): SegmentsOf => {
  // A cluster's id is its smallest member id, not the algorithm's index: the index renumbers
  // when the graph changes, the smallest member rarely does.
  const smallest = new Map<number, string>();
  const size = new Map<number, number>();
  for (const node of nodes) {
    const cluster = assignments.get(node.id);
    if (cluster === undefined) continue;
    size.set(cluster, (size.get(cluster) ?? 0) + 1);
    const current = smallest.get(cluster);
    if (current === undefined || node.id < current) smallest.set(cluster, node.id);
  }
  return (node) => {
    const cluster = assignments.get(node.id);
    // A node left on its own is an isolated node, not a found Group.
    if (cluster === undefined || (size.get(cluster) ?? 0) < 2) return [];
    return [{ part: `${algorithm}:${smallest.get(cluster)}`, naming: { kind: "unnamed" } }];
  };
};

/**
 * k-core's shells: one Group per core number, "core 3" holding the nodes whose core number is 3
 * (in a part of the graph where every node has 3 or more links inside it, and in no denser one),
 * densest first. A node with no links (core 0) is in none.
 */
const coreSegments =
  (cores: ReadonlyMap<string, number>): SegmentsOf =>
  (node) => {
    const core = cores.get(node.id);
    if (core === undefined || core < 1) return [];
    return [{ part: `k-core:${core}`, naming: { kind: "fixed", label: `core ${core}` }, rank: -core }];
  };

const algorithmSegments = (
  algorithm: GroupingAlgorithm,
  nodes: readonly GroupingNodeInput[],
  values: ReadonlyMap<string, number> | null
): SegmentsOf => {
  const assignments = values ?? new Map<string, number>();
  switch (algorithm) {
    case "louvain":
    case "components":
      return clusterSegments(algorithm, nodes, assignments);
    case "k-core":
      return coreSegments(assignments);
    default:
      return assertNever(algorithm);
  }
};

interface Draft {
  id: string;
  parentId: string | null;
  level: number;
  keyIndex: number;
  naming: Naming;
  rank: number;
  tone?: GroupTone;
  members: string[];
}

interface Fate {
  kind: "keep" | "fold" | "drop";
  /** The "other" Group a folded Group's members join. */
  otherId?: string;
}

const EMPTY: GroupingMembership = { groups: [], membership: new Map(), character: "category" };

/**
 * How many links each node has among `nodeIds`: every link whose two ends are both in the set
 * and differ counts once for each end (parallel links count each time). A node with none is
 * absent. A Group's hub is read off these (`bestLinkedId`).
 */
export const linkDegrees = (
  nodeIds: ReadonlySet<string>,
  links: readonly { source: unknown; target: unknown }[]
): Map<string, number> => {
  const degree = new Map<string, number>();
  for (const link of links) {
    const source = String(link.source);
    const target = String(link.target);
    if (source === target || !nodeIds.has(source) || !nodeIds.has(target)) continue;
    degree.set(source, (degree.get(source) ?? 0) + 1);
    degree.set(target, (degree.get(target) ?? 0) + 1);
  }
  return degree;
};

/**
 * A Group's hub, the member the Group is named after: the one with the most links, then the
 * smaller label, then the smaller id. `labelOf` gives a member's label (its id when it has none).
 * `members` is not empty.
 */
export const bestLinkedId = (
  members: readonly string[],
  degree: ReadonlyMap<string, number>,
  labelOf: (id: string) => string
): string =>
  members.reduce((best, candidate) => {
    const d = (degree.get(candidate) ?? 0) - (degree.get(best) ?? 0);
    if (d !== 0) return d > 0 ? candidate : best;
    const a = labelOf(candidate);
    const b = labelOf(best);
    if (a !== b) return a < b ? candidate : best;
    return candidate < best ? candidate : best;
  });

export const computeGroupingMembership = (
  input: GroupingGraphInput,
  keys: readonly GroupingKey[],
  options: GroupingMembershipOptions = {}
): GroupingMembership => {
  const character = groupingCharacter(keys);
  for (const key of keys) {
    if (key.kind === "algorithm" && !groupingAlgorithmAvailable(key.algorithm)) {
      return { ...EMPTY, character, unavailable: `Grouping by ${groupingAlgorithmWord(key.algorithm)} isn't available yet.` };
    }
    const problem = bandsProblem(key);
    if (problem !== null) return { ...EMPTY, character, unavailable: problem };
  }
  if (keys.length === 0) return { ...EMPTY, character };

  // Each algorithm a key names, read once. A failure on this graph leaves no Groups and says why.
  const reads = new Map<GroupingAlgorithm, GroupingAlgorithmValues>();
  for (const key of keys) {
    if (key.kind !== "algorithm" || reads.has(key.algorithm)) continue;
    const read = options.algorithm?.(key.algorithm) ?? { values: null, current: true };
    if (read.error !== undefined) {
      return { ...EMPTY, character, unavailable: `Couldn't group by ${groupingAlgorithmWord(key.algorithm)}. ${read.error}` };
    }
    reads.set(key.algorithm, read);
  }
  const waiting = [...reads.values()].filter((read) => !read.current);
  const pending: GroupingMembership["pending"] =
    waiting.length === 0 ? undefined : waiting.some((read) => read.values === null) ? "first" : "refresh";

  const minSize = Math.max(1, options.minGroupSize ?? DEFAULT_MIN_GROUP_SIZE);
  const seen = new Set<string>();
  const nodes: GroupingNodeInput[] = [];
  for (const node of input.nodes) {
    const id = String(node.id);
    if (seen.has(id)) continue;
    seen.add(id);
    nodes.push(node.id === id ? node : { ...node, id });
  }
  nodes.sort((a, b) => byCode(a.id, b.id));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const degree = linkDegrees(new Set(nodeById.keys()), input.links);

  const pathField = options.pathField === undefined ? detectPathField(nodes) : options.pathField;
  // Each Graph fact a key names, read once (#216): worked out only now, and only for these keys.
  const factValues = new Map<string, ReadonlyMap<string, GraphFactValue>>();
  const factOf = (name: string): ReadonlyMap<string, GraphFactValue> => {
    let values = factValues.get(name);
    if (!values) {
      values = options.fact?.(name) ?? new Map();
      factValues.set(name, values);
    }
    return values;
  };
  // The query lines a `queries` key sorts by, read once and only if a key asks.
  let queryLines: readonly GroupingQueryLine[] | undefined;
  const queryLinesOf = (): readonly GroupingQueryLine[] => (queryLines ??= options.queryLines?.() ?? []);
  const segmentsOf: SegmentsOf[] = keys.map((key) => {
    switch (key.kind) {
      case "field":
        return fieldSegments(nodes, key.field);
      case "folder":
        return folderSegments({ nodes, links: input.links }, pathField);
      case "relation":
        return relationSegments({ nodes, links: input.links }, key.relation);
      case "algorithm":
        return algorithmSegments(key.algorithm, nodes, reads.get(key.algorithm)!.values);
      case "number":
        return numberSegments(key, nodes, options.scope, factOf);
      case "fact":
        return factSegments(key.fact, factOf(key.fact), input.facts?.find((entry) => entry.fact === key.fact)?.categories);
      case "queries":
        return queriesSegments(queryLinesOf(), nodes, options.scope);
      case "order":
        return orderSegments(key, nodes, options.scope);
      default:
        return assertNever(key);
    }
  });

  // Each node's path of Group ids, and every Group's members.
  const drafts = new Map<string, Draft>();
  const paths = new Map<string, string[]>();
  for (const node of nodes) {
    if (options.scope && !options.scope.has(node.id)) continue;
    const path: string[] = [];
    let parentId: string | null = null;
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const segments = segmentsOf[keyIndex]!(node);
      if (segments.length === 0) break;
      for (const segment of segments) {
        const id = nestedGroupId(parentId, segment.part);
        let draft = drafts.get(id);
        if (!draft) {
          draft = {
            id,
            parentId,
            level: path.length,
            keyIndex,
            naming: segment.naming,
            rank: segment.rank ?? 0,
            ...(segment.tone ? { tone: segment.tone } : {}),
            members: [],
          };
          drafts.set(id, draft);
        }
        draft.members.push(node.id);
        path.push(id);
        parentId = id;
      }
    }
    if (path.length > 0) paths.set(node.id, path);
  }

  const bestLinked = (members: readonly string[]): GroupingNodeInput =>
    nodeById.get(bestLinkedId(members, degree, (id) => nodeById.get(id)!.label ?? id))!;

  const around = (members: readonly string[]): string => {
    const hub = bestLinked(members);
    const label = hub.label ?? hub.id;
    return members.length === 1 ? label : `Around ${label}`;
  };

  const mostCommon = (members: readonly string[], field: string): string | null => {
    const counts = new Map<string, number>();
    for (const id of members) {
      const name = scalarValue(nodeById.get(id)?.properties?.[field]);
      if (name !== null) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [name, count] of counts) {
      if (count > bestCount || (count === bestCount && best !== null && name < best)) {
        best = name;
        bestCount = count;
      }
    }
    return best;
  };

  const labelOf = (draft: Draft): string => {
    switch (draft.naming.kind) {
      case "fixed":
        return draft.naming.label;
      case "named-by":
        return mostCommon(draft.members, draft.naming.nameField) ?? draft.naming.fallback ?? around(draft.members);
      case "unnamed":
        return around(draft.members);
      default:
        return assertNever(draft.naming);
    }
  };

  const childrenOf = new Map<string | null, Draft[]>();
  for (const draft of drafts.values()) {
    const siblings = childrenOf.get(draft.parentId);
    if (siblings) siblings.push(draft);
    else childrenOf.set(draft.parentId, [draft]);
  }

  // Decide each Group's fate top-down; only kept Groups' children are ever reached.
  const fates = new Map<string, Fate>();
  const groups: GroupingGroup[] = [];
  // Siblings: the outer key's Groups first (a folder's sub-folders before its communities),
  // then by rank (k-core's densest shell first), then largest first, then by name.
  interface Ranked {
    keyIndex: number;
    rank: number;
    size: number;
    label: string;
    id: string;
  }
  const bySize = (a: Ranked, b: Ranked) =>
    a.keyIndex - b.keyIndex ||
    a.rank - b.rank ||
    b.size - a.size ||
    byCode(a.label, b.label) ||
    byCode(a.id, b.id);

  const visit = (parent: GroupingGroup | null) => {
    const parentId = parent?.id ?? null;
    const children = childrenOf.get(parentId) ?? [];
    const keyIndices = [...new Set(children.map((child) => child.keyIndex))];
    const kept: Array<Ranked & { group: GroupingGroup }> = [];
    const others: GroupingGroup[] = [];
    for (const keyIndex of keyIndices) {
      const set = children.filter((child) => child.keyIndex === keyIndex);
      // A Band never folds into "other", since its place in the range is the point (#211), nor
      // does a yes or no Graph fact's two (#216). The only exceptions to the size floor (owner ruling, #122), and only for these keys.
      const tiny = neverFolds(keys[keyIndex]!) ? [] : set.filter((child) => child.members.length < minSize);
      // Every sub-Group too small: the level adds nothing, its nodes stay in the parent.
      if (parent !== null && tiny.length === set.length) {
        for (const child of set) fates.set(child.id, { kind: "drop" });
        continue;
      }
      if (tiny.length > 0) {
        const otherId = otherGroupId(parentId, keyIndex);
        for (const child of tiny) fates.set(child.id, { kind: "fold", otherId });
        others.push({
          id: otherId,
          label: parent ? `other in ${parent.label}` : "other",
          level: parent ? parent.level + 1 : 0,
          parentId,
          memberCount: tiny.reduce((sum, child) => sum + child.members.length, 0),
          keyIndex,
          character: groupingKeyCharacter(keys[keyIndex]!),
          other: true,
        });
      }
      for (const child of set) {
        if (tiny.includes(child)) continue;
        fates.set(child.id, { kind: "keep" });
        const label = labelOf(child);
        kept.push({
          keyIndex,
          rank: child.rank,
          size: child.members.length,
          label,
          id: child.id,
          group: {
            id: child.id,
            label,
            level: child.level,
            parentId,
            memberCount: child.members.length,
            keyIndex,
            character: groupingKeyCharacter(keys[keyIndex]!),
            other: false,
            ...(child.tone ? { tone: child.tone } : {}),
          },
        });
      }
    }
    kept.sort(bySize);
    for (const entry of kept) {
      groups.push(entry.group);
      visit(entry.group);
    }
    for (const other of others.sort((a, b) => a.keyIndex - b.keyIndex)) groups.push(other);
  };
  visit(null);

  const membership = new Map<string, string[]>();
  for (const [nodeId, path] of paths) {
    const resolved: string[] = [];
    for (const id of path) {
      const fate = fates.get(id);
      if (!fate || fate.kind === "drop") break;
      if (fate.kind === "fold") {
        resolved.push(fate.otherId!);
        break;
      }
      resolved.push(id);
    }
    if (resolved.length > 0) membership.set(nodeId, resolved);
  }

  return { groups, membership, character, ...(pending ? { pending } : {}) };
};
