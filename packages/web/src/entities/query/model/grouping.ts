
import type { Source } from "./derivedQuery";
import type { TimelineUnit } from "./orderSteps";

/**
 * A Grouping (CONTEXT.md § Structure): a Query that sorts the Scene's nodes into Groups by a
 * key, optionally nested with `then` and scoped to some nodes (`group [kind = code] by folder
 * then community`). The owner's decisions are GitHub #105 and #122.
 *
 * React-free by rule 7: types and pure helpers only. Membership is computed on read by the
 * derivation layer (`features/scene/derivation/groupings`), never stored.
 */

/**
 * Algorithms a Grouping can name (#126): Louvain's clusters, connected components (links taken
 * undirected), and k-core's shells by core number. Each runs on a Worker when its Grouping is
 * read (`features/scene/derivation/groupings/groupingAlgorithmResults.ts`).
 */
export const GROUPING_ALGORITHMS = ["louvain", "components", "k-core"] as const;
export type GroupingAlgorithm = (typeof GROUPING_ALGORITHMS)[number];

const AVAILABLE_ALGORITHMS: ReadonlySet<GroupingAlgorithm> = new Set(GROUPING_ALGORITHMS);

/**
 * The word a person reads and types for each algorithm (ticket 048): the Group line, the toolbar,
 * the legend and the palette's grammar. The stored key stays the algorithm's own name, so a saved
 * Grouping, a shared Scene and a tour query keep working with no migration, and the algorithm
 * behind `communities` can change without touching either.
 */
export const GROUPING_ALGORITHM_WORDS: Readonly<Record<GroupingAlgorithm, string>> = {
  louvain: "communities",
  components: "components",
  "k-core": "k-core",
};

/**
 * Other words the grammar reads for an algorithm (and the key menu's search finds it by): the
 * algorithm's own name, which every earlier line and saved Grouping used, and plain near words.
 * `community`, singular, is not one: that is the Graphify field of the same name.
 */
export const GROUPING_ALGORITHM_ALIASES: Readonly<Record<GroupingAlgorithm, readonly string[]>> = {
  louvain: ["louvain", "cluster", "clusters", "clustering"],
  components: ["component"],
  "k-core": ["kcore"],
};

/** The word a person reads for an algorithm: `communities` for the stored `louvain`. */
export const groupingAlgorithmWord = (algorithm: GroupingAlgorithm): string => GROUPING_ALGORITHM_WORDS[algorithm];

/** The algorithm a word names, its own word or an alias, whatever its case; undefined for any other word. */
export const groupingAlgorithmNamed = (word: string): GroupingAlgorithm | undefined => {
  const lower = word.trim().toLowerCase();
  return GROUPING_ALGORITHMS.find(
    (algorithm) => GROUPING_ALGORITHM_WORDS[algorithm] === lower || GROUPING_ALGORITHM_ALIASES[algorithm].includes(lower)
  );
};

/** What each algorithm's Groups are, in one line of plain words: the key menus' and the palette's hint. */
export const GROUPING_ALGORITHM_HINTS: Readonly<Record<GroupingAlgorithm, string>> = {
  louvain: "groups found from the links",
  components: "separate pieces, each held together by links",
  "k-core": "layers by how densely linked, densest first",
};

/** The Graphify field named `community`: a number or name the file wrote, not the Groups `communities` finds. */
export const isCommunityField = (field: string): boolean => field.trim().toLowerCase() === "community";

/**
 * An algorithm's hint on this data. Where the file has its own `community` field, which the key
 * menu lists as "Community" right beside "Communities", the hint says which is which; the field's
 * own hint says the other half (`groupingKeyLabels.ts`).
 */
export const groupingAlgorithmHint = (
  algorithm: GroupingAlgorithm,
  vocabulary: Pick<GroupingKeyVocabulary, "fields"> | undefined
): string =>
  algorithm === "louvain" && vocabulary?.fields.some((entry) => isCommunityField(entry.field))
    ? "groups found from the links, not the file's community field"
    : GROUPING_ALGORITHM_HINTS[algorithm];

/**
 * Whether this build can run the algorithm. Every one it names runs today; a later algorithm
 * the grammar learns before it runs (#99's second wave) is refused here, in plain words.
 */
export const groupingAlgorithmAvailable = (algorithm: GroupingAlgorithm): boolean =>
  AVAILABLE_ALGORITHMS.has(algorithm);

/**
 * How a number splits into Bands (#211; CONTEXT.md "Band"): how many, 2 to 10, and how. Each
 * field is absent at its default, so equal settings record equal keys: 4 Bands of equal width. The
 * Legend's Band controls are #213's; they read and write this through `withKeyBands`.
 */
export interface GroupingBands {
  count?: number;
  method?: BandMethod;
}

/** Equal width (the default) splits the range evenly; equal counts puts about as many nodes in each Band. */
export const BAND_METHODS = ["equal-width", "equal-counts"] as const;
export type BandMethod = (typeof BAND_METHODS)[number];

export const MIN_BANDS = 2;
export const MAX_BANDS = 10;
export const DEFAULT_BANDS = 4;

/** Whether a count of Bands is one a Grouping takes: a whole number from 2 to 10. */
export const isBandCount = (count: number): boolean => Number.isInteger(count) && count >= MIN_BANDS && count <= MAX_BANDS;

/**
 * The number a `number` key splits into Bands: a node field's (over its minimum to maximum), or a
 * number Graph fact's (#216, likewise).
 */
export type GroupingNumber =
  | { of: "field"; field: string }
  /** A number Graph fact (#216), by its name: `number of links`. */
  | { of: "fact"; fact: string };

/** Whether two numbers are the same number, whatever Bands split them: a Grouping never splits one twice. */
export const sameGroupingNumber = (a: GroupingNumber, b: GroupingNumber): boolean => {
  if (a.of === "field" && b.of === "field") return a.field === b.field;
  if (a.of === "fact" && b.of === "fact") return a.fact === b.fact;
  return false;
};

/**
 * One nesting key. Discriminated by tag (rule 10):
 * - `field`: a category field, a node property such as `community`; `kind` reads the node's kind;
 * - `folder`: the path field's directory levels, each level a nesting step;
 * - `relation`: a containment relation such as `contains`, which builds a tree of its links;
 * - `algorithm`: a clustering the app computes, such as `louvain`;
 * - `number`: a number in Bands (#211): a node field's or a Graph fact's ({@link GroupingNumber});
 * - `fact`: a yes or no Graph fact (#216) in two Groups, `yes` and `no`. A number Graph fact is a
 *   `number` key;
 * - `queries`: every console query line is a Group; a node is in the newest line (the last in
 *   list order) whose results hold it, else in "In no query";
 * - `order`: the steps of an ordered field are Groups (`created in steps`): each node is in the
 *   step whose Timeline hide filter first shows it (`orderSteps.ts`), in step order. The key holds
 *   the field and, when fixed, the calendar unit, never the step values: the steps are worked out
 *   on read, so they follow the data.
 *
 * The Band key is the one over a number, `number`. It carries {@link GroupingBands}; `keyBands`
 * resolves them and `withKeyBands` sets them.
 */
export type GroupingKey =
  | { kind: "field"; field: string }
  | { kind: "folder" }
  | { kind: "relation"; relation: string }
  | { kind: "algorithm"; algorithm: GroupingAlgorithm }
  | { kind: "number"; number: GroupingNumber; bands?: GroupingBands }
  | { kind: "fact"; fact: string }
  | { kind: "queries" }
  | { kind: "order"; field: string; unit?: TimelineUnit };

/**
 * A Band key's settings with every default filled in, or null for a key that is not over a
 * number (a category field, a folder).
 */
export interface ResolvedBands {
  count: number;
  method: BandMethod;
}

export const keyBands = (key: GroupingKey): ResolvedBands | null => {
  if (key.kind === "number") {
    return { count: key.bands?.count ?? DEFAULT_BANDS, method: key.bands?.method ?? "equal-width" };
  }
  return null;
};

/**
 * The key with these Band settings, a default left out so equal settings record equal keys: a
 * count of 4, equal width. A key that is not over a number comes back as it is.
 */
export const withKeyBands = (key: GroupingKey, bands: GroupingBands): GroupingKey => {
  if (key.kind !== "number") return key;
  const count = bands.count !== undefined && bands.count !== DEFAULT_BANDS ? bands.count : undefined;
  const method = bands.method === "equal-counts" ? bands.method : undefined;
  const { bands: _previous, ...rest } = key;
  const next: GroupingBands = {
    ...(count !== undefined ? { count } : {}),
    ...(method !== undefined ? { method } : {}),
  };
  return Object.keys(next).length > 0 ? { ...rest, bands: next } : rest;
};

/** What a Grouping sorts by: its keys, outermost first, and the nodes it applies to. */
export interface GroupingSpec {
  /** At least one key. Each later key nests inside the Groups of the one before it. */
  keys: GroupingKey[];
  /** The nodes the Grouping applies to; absent means every node in the Scene. */
  scope?: Source;
}

/** The two switches a Grouping line carries (#105 point 4). */
export type GroupingFlag = "arrange" | "outline";
export const GROUPING_FLAGS: readonly GroupingFlag[] = ["arrange", "outline"];

/**
 * How far a Grouping line folds its Groups into their hubs. `layer` counts rungs of the Group
 * hierarchy from the finest: 0 folds nothing, 1 folds the finest Groups, a layer above the top
 * folds to the top. `shut` lists Group ids folded by themselves (a finer gesture), `open` Group
 * ids opened inside a folded layer. Both hold Group ids, never node ids. The shape
 * {@link normalizeFold} returns: a whole layer, sorted lists that share no id, an empty list
 * left out.
 */
export interface GroupingFold {
  layer: number;
  open?: string[];
  shut?: string[];
}

/**
 * The Grouping query's producer: what it computes (a partition of the scene's nodes, not a
 * set, which is why it is its own producer rather than a pipeline) plus which of the two
 * switches it holds. At most one enabled Grouping holds each switch; see
 * {@link resolveGroupingFlagHolders} and the Grouping commands.
 */
export interface GroupingProducer extends GroupingSpec {
  kind: "grouping";
  /** Tree mode and the forces lay the Scene out by this Grouping. */
  arrange: boolean;
  /** Territories draw this Grouping's Groups. */
  outline: boolean;
  /**
   * When this line was last switched on, as a sequence number the query store stamps on every
   * enable, whatever the path (creation, the plain on/off switch, a Block, undo). Two enabled
   * lines claiming one switch resolve to the higher stamp. Saved with the line, so the
   * choice survives a reload and a share link. Absent on a line the store has not stamped yet.
   */
  enabledSeq?: number;
  /**
   * Category Groups whose territory the user hid with the legend's eye (#129; owner ruling on
   * #122 Q2: a category Group hides only its territory). Group ids, sorted. Saved with the line,
   * so undo, a share link and a Block that turns the line on carry it; absent means none. It
   * changes what territories draw, never membership, so `groupingSpecKey` leaves it out. A
   * structural Group's eye hides its members with a hide query instead.
   */
  hiddenTerritories?: string[];
  /**
   * Colours the user gave Groups in the Filters (a row's swatch or menu) (#213: "a changed colour is kept with the
   * Grouping line"), Group id to `#rrggbb`. A Group named here draws its territory, its nested
   * Groups' shades and its swatches from this colour instead of the palette's or its Band's.
   * Saved with the line like `hiddenTerritories`, so undo, a share link and a Block carry it; absent
   * means none. It changes how territories look, never membership, so `groupingSpecKey` leaves it out.
   */
  groupColors?: Record<string, string>;
  /**
   * Whether a node in one of this line's Groups takes its Group's colour (the Legend's "Colour
   * nodes"). Absent means off, except on a line whose first key is `queries`, which reads as on
   * (`paintsNodes` holds the rule). Saved with the line like `groupColors`; it changes how nodes
   * look, never membership, so `groupingSpecKey` leaves it out.
   */
  paintNodes?: boolean;
  /**
   * How far this line folds its Groups into their hubs ({@link GroupingFold}). Saved with the
   * line like `groupColors`, so undo, a Workspace and a share link carry it; absent means nothing
   * is folded. It changes what the Scene shows of the Groups, never membership, so
   * `groupingSpecKey` leaves it out. A layer means something else on other keys, so the live line
   * drops it when its keys or scope change (`setLiveGrouping`), and a frozen copy never carries
   * one.
   */
  fold?: GroupingFold;
}

/** Whether two lines give their Groups the same colours (`groupColors`; absent equals empty). */
export const sameGroupColors = (
  a: Pick<GroupingProducer, "groupColors">,
  b: Pick<GroupingProducer, "groupColors">
): boolean => {
  const left = Object.entries(a.groupColors ?? {});
  const right = b.groupColors ?? {};
  return left.length === Object.keys(right).length && left.every(([id, color]) => right[id] === color);
};

/** Whether a Grouping line colours its nodes: its field, else on only for a `queries` first key. */
export const paintsNodes = (producer: Pick<GroupingProducer, "keys" | "paintNodes">): boolean =>
  producer.paintNodes ?? producer.keys[0]?.kind === "queries";

/** A fold's layer as a whole number from 0: a fraction rounds down; NaN, infinity or a negative reads as 0. */
const wholeLayer = (layer: number): number => (Number.isFinite(layer) ? Math.max(0, Math.floor(layer)) : 0);

/** Group ids sorted and once each, less any in `skip`; anything but a non-empty string is dropped. */
const foldIds = (ids: readonly string[] | undefined, skip: ReadonlySet<string> = new Set()): string[] =>
  [...new Set((ids ?? []).filter((id) => typeof id === "string" && id !== "" && !skip.has(id)))].sort();

const sameIds = (a: readonly string[] = [], b: readonly string[] = []): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * The fold as a line stores it: a whole layer from 0, `open` and `shut` sorted and once each, the
 * two sharing no Group (`shut` wins: a Group folded by itself is not also open), an empty list
 * left out. Null when nothing is folded (layer 0 and both lists empty), so an unfolded line
 * carries no field.
 */
export const normalizeFold = (fold: GroupingFold | null | undefined): GroupingFold | null => {
  if (!fold) return null;
  const layer = wholeLayer(fold.layer);
  const shut = foldIds(fold.shut);
  const open = foldIds(fold.open, new Set(shut));
  if (layer === 0 && open.length === 0 && shut.length === 0) return null;
  return { layer, ...(open.length > 0 ? { open } : {}), ...(shut.length > 0 ? { shut } : {}) };
};

/**
 * The fold with one Group's own state set: `open` opens it inside a folded layer, `shut` folds it
 * by itself, `clear` gives it back to the layer. Each takes the id out of the other list, and the
 * layer stays. Normalized, so null when nothing is left folded.
 */
export const foldWithGroup = (
  fold: GroupingFold | null | undefined,
  groupId: string,
  mode: "open" | "shut" | "clear"
): GroupingFold | null => {
  const base = normalizeFold(fold) ?? { layer: 0 };
  const without = (ids: readonly string[] | undefined): string[] => (ids ?? []).filter((id) => id !== groupId);
  return normalizeFold({
    layer: base.layer,
    open: mode === "open" ? [...(base.open ?? []), groupId] : without(base.open),
    shut: mode === "shut" ? [...(base.shut ?? []), groupId] : without(base.shut),
  });
};

/**
 * The fold at a layer (Collapse and Expand): `layer` clamped to 0 through `top` when the number
 * of rungs is known. A press is one gesture that starts over, so it clears `open` and `shut`; the
 * fold passed in is read for nothing today and is kept so the call has `foldWithGroup`'s shape.
 * Normalized, so null at layer 0.
 */
export const foldAtLayer = (_fold: GroupingFold | null | undefined, layer: number, top?: number): GroupingFold | null => {
  const rungs = top !== undefined && Number.isFinite(top) ? wholeLayer(top) : Number.POSITIVE_INFINITY;
  return normalizeFold({ layer: Math.min(wholeLayer(layer), rungs) });
};

/** Whether two folds read the same once normalized; absent, null and `{ layer: 0 }` are one. */
export const sameFold = (a: GroupingFold | null | undefined, b: GroupingFold | null | undefined): boolean => {
  const left = normalizeFold(a);
  const right = normalizeFold(b);
  if (!left || !right) return left === right;
  return left.layer === right.layer && sameIds(left.open, right.open) && sameIds(left.shut, right.shut);
};

/**
 * Category Groups (a field, a community, an algorithm) sort nodes that have no place of their
 * own; structural Groups (a folder, a containment tree) are where nodes live. Owner ruling on
 * #122 Q2: hiding a category Group hides only its territory, hiding a structural one hides its
 * members too.
 */
export type GroupingCharacter = "category" | "structural";

/** A Band Group's place on its key's colour ramp; see `GroupingGroup.tone`. */
export type GroupTone =
  /** Bands of one number: one hue, light (0) to dark (1). */
  | { ramp: "one-hue"; at: number }
  /** A node with no value for the number. */
  | { ramp: "neutral" };

export const groupingKeyCharacter = (key: GroupingKey): GroupingCharacter =>
  key.kind === "folder" || key.kind === "relation" ? "structural" : "category";

/** A whole Grouping's character; `mixed` when its levels disagree (`folder then community`). */
export const groupingCharacter = (keys: readonly GroupingKey[]): GroupingCharacter | "mixed" => {
  const characters = new Set(keys.map(groupingKeyCharacter));
  if (characters.size !== 1) return "mixed";
  return characters.has("structural") ? "structural" : "category";
};

/** Canonical form of one key, field order fixed so equal keys print equal JSON. */
const keyShape = (key: GroupingKey): unknown[] => {
  switch (key.kind) {
    case "field":
      return ["field", key.field];
    case "folder":
      return ["folder"];
    case "relation":
      return ["relation", key.relation];
    case "algorithm":
      return ["algorithm", key.algorithm];
    case "number": {
      const bands = keyBands(key)!;
      const number = key.number.of === "field" ? ["field", key.number.field] : ["fact", key.number.fact];
      return ["number", number, bands.count, bands.method];
    }
    case "fact":
      return ["fact", key.fact];
    case "queries":
      return ["queries"];
    case "order":
      return ["order", key.field, key.unit ?? null];
  }
};

/** JSON with every object's fields sorted, so equal values print equal whatever order built them. */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, field]) => field !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/**
 * A stable string for what a Grouping sorts by: equal specs give equal keys, whatever field
 * order built them. The switches and the enable stamp are left out on purpose, since they never
 * change membership; the derivation caches on this and `setLiveGrouping` compares on it.
 */
export const groupingSpecKey = (spec: GroupingSpec): string =>
  canonicalJson([spec.keys.map(keyShape), spec.scope ?? null]);

/** The enabled Grouping that holds each switch, if any. */
export interface GroupingFlagHolders<Q> {
  arrange?: Q;
  outline?: Q;
}

/**
 * Which enabled Grouping holds each switch. The Grouping commands keep at most one enabled
 * holder per switch, but the plain on/off switch, a Block or an undo can turn an older line
 * back on without them. The controller's ruling (fix round 1): the line switched on most
 * recently (highest `enabledSeq`) holds the switches it keeps; lines with no stamp, or equal
 * ones, fall back to list order (later wins). A switched-off Grouping holds nothing.
 */
export const resolveGroupingFlagHolders = <Q extends { enabled?: boolean }>(
  queries: readonly Q[],
  producerOf: (query: Q) => GroupingProducer | undefined
): GroupingFlagHolders<Q> => {
  const holders: GroupingFlagHolders<Q> = {};
  const holderSeq: Partial<Record<GroupingFlag, number>> = {};
  for (const query of queries) {
    if (query.enabled === false) continue;
    const producer = producerOf(query);
    if (!producer) continue;
    const seq = producer.enabledSeq ?? Number.NEGATIVE_INFINITY;
    for (const flag of GROUPING_FLAGS) {
      if (!producer[flag]) continue;
      const current = holderSeq[flag];
      if (current === undefined || seq >= current) {
        holders[flag] = query;
        holderSeq[flag] = seq;
      }
    }
  }
  return holders;
};

/** A category field the key vocabulary offers, with how many values it takes. */
export interface GroupingFieldEntry {
  field: string;
  /** Distinct values across the nodes that carry it. */
  distinct: number;
  /** Nodes that carry a value. */
  covered: number;
}

/** A relation the key vocabulary offers, with its link count. */
export interface GroupingRelationEntry {
  relation: string;
  count: number;
  /** A relation known to mean "contains" (it builds a tree); listed first. */
  containment: boolean;
}

/**
 * A Graph fact's kind (#216): a number, which groups in Bands; yes or no, which groups in two; or a
 * category, one Group per named value in its own order (a node's role, semantra/obsidian-demo/144).
 */
export type GraphFactKind = "number" | "yes-or-no" | "category";

/**
 * A Graph fact the key vocabulary offers (#216; CONTEXT.md "Graph fact"): a value the app works out
 * for each node from the graph, such as its number of links. It is no field: it has its own keys, a
 * number in Bands (`number` over `{ of: "fact" }`), yes or no in two Groups (`fact`), so a file's
 * field of any name neither hides it nor is covered by it.
 */
export interface GroupingFactEntry {
  /** Its name, in plain words: "number of links". */
  fact: string;
  kind: GraphFactKind;
  /** What it is, in a few plain words: "how many links each node has". */
  hint: string;
  /** A category's values, in the order its Groups list: "Hub", "Map of maps", ... */
  categories?: readonly string[];
}

/** The Graph fact a name names (#216), whatever its case. */
export const graphFactOf = (
  vocabulary: Pick<GroupingKeyVocabulary, "facts"> | undefined,
  name: string
): GroupingFactEntry | undefined => {
  const lower = name.trim().toLowerCase();
  return vocabulary?.facts?.find((entry) => entry.fact.toLowerCase() === lower);
};

/**
 * The keys a Grouping can use on the current data. Until the Blueprint exists (#118) one
 * function derives it from the graph (`groupingKeyVocabulary` in the derivation layer); the
 * Blueprint replaces that function, not this shape.
 */
export interface GroupingKeyVocabulary {
  fields: GroupingFieldEntry[];
  relations: GroupingRelationEntry[];
  /** Present when nodes carry a file path, so `folder` can nest by its directories. */
  folder: { pathField: string; folderCount: number } | null;
  algorithms: readonly GroupingAlgorithm[];
  /** The Graph facts some node has (#216), in their order; absent means none. */
  facts?: readonly GroupingFactEntry[];
}
