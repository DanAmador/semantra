import {
  LEAN_CONTAINS,
  LEAN_DOCS_PROPERTY,
  LEAN_EXPLICIT_PROPERTY,
  LEAN_USE_RELATIONS,
  LEAN_WIKIDATA_PROPERTY,
  isExplicitLink,
  leanDocsUrl,
  moduleNodeId,
  CompactGraphBuilder,
  findNode,
  nodeId as compactNodeId,
  nodeKindOf,
  nodeLabel,
  type CompactGraph,
  type LinkInput,
  type NodeInput,
} from "@semantra/core";

import { importedSceneId, parseImportedSceneId, type ImportedDatasetId } from "./identity";

/**
 * A Dataset's index (#268): its graph held compact ({@link CompactGraph}: integer nodes, links in
 * typed arrays both ways), and its nodes and links made only when something asks for them, then
 * kept. A search, an expand, a topic or a path makes the nodes it returns and no others, so a file
 * of any size up to all of Mathlib can be dropped.
 *
 * Two kinds of file feed it ({@link IndexSource}): a file read with a Mapping (JSON, RDF), whose
 * records are in memory already, and a Lean proof map (NDJSON), read a slice at a time on the read
 * Worker, whose long text stays in the File. The views (`nodes`, `links`, `adjacency`, `byLabel`,
 * `fieldValues`) keep the shapes the connector always read; each answers from the compact graph.
 */

/** One link of a node, seen from that node. */
export interface Adjacent {
  linkId: string;
  neighborId: string;
  /** Direction of the link relative to the node this entry is filed under. */
  direction: "in" | "out";
  relation: string | undefined;
}

/** What a kind of file says about its nodes and links, by their numbers in the compact graph. */
export interface IndexSource {
  /** The node as the Scene takes it: scene id, label, kind, provenance and the file's own fields. */
  makeNode(node: number): NodeInput;
  /** The value a match field reads on a node (`kind`, `label`, a property), made cheaply where it can be. */
  fieldValue(node: number, field: string, made: () => NodeInput): unknown;
  /** Every match field a node carries, the same for every node of the Dataset. */
  fieldNames(): readonly string[];
  /** The relation of link number `link`, whose kind byte is `kind`; undefined when it has none. */
  relationOf(link: number, kind: number): string | undefined;
  /** The link's id in the file (its scene id is namespaced under the Dataset). */
  linkRawId(link: number, from: number): string;
  /** The link as the Scene takes it. */
  makeLink(link: number, from: number, to: number, kind: number): LinkInput;
  /** The link a raw link id names, with the node it starts at; null when none. */
  findLink(rawId: string): { link: number; from: number } | null;
}

/** A read-only Map whose entries are worked out when asked, never all held at once. */
class LazyMap<V> implements ReadonlyMap<string, V> {
  constructor(
    private readonly look: (key: string) => V | undefined,
    private readonly holds: (key: string) => boolean,
    private readonly count: () => number,
    private readonly keyList: () => Iterable<string>,
  ) {}
  get(key: string): V | undefined {
    return this.look(key);
  }
  has(key: string): boolean {
    return this.holds(key);
  }
  get size(): number {
    return this.count();
  }
  *keys(): MapIterator<string> {
    yield* this.keyList();
  }
  *values(): MapIterator<V> {
    for (const key of this.keyList()) yield this.look(key)!;
  }
  *entries(): MapIterator<[string, V]> {
    for (const key of this.keyList()) yield [key, this.look(key)!];
  }
  [Symbol.iterator](): MapIterator<[string, V]> {
    return this.entries();
  }
  forEach(visit: (value: V, key: string, map: ReadonlyMap<string, V>) => void, thisArg?: unknown): void {
    for (const [key, value] of this.entries()) visit.call(thisArg, value, key, this);
  }
}

/** Calls `visit` for each link of `node`, out and in merged back into the order the links were added. */
const forEachLinkOf = (
  graph: CompactGraph,
  node: number,
  visit: (neighbour: number, link: number, direction: "in" | "out", kind: number) => void,
): void => {
  const { out, in: inward } = graph;
  let o = out.offsets[node];
  const oEnd = out.offsets[node + 1];
  let i = inward.offsets[node];
  const iEnd = inward.offsets[node + 1];
  while (o < oEnd || i < iEnd) {
    // A link from a node to itself is filed out, then in, as the file gave it once.
    if (i >= iEnd || (o < oEnd && out.links[o] <= inward.links[i])) {
      visit(out.targets[o], out.links[o], "out", out.kinds[o]);
      o += 1;
    } else {
      visit(inward.targets[i], inward.links[i], "in", inward.kinds[i]);
      i += 1;
    }
  }
};

/**
 * A Dataset's compact graph read by node numbers: what a scan of the whole Dataset uses (its roots, a
 * member count, a search), allocating nothing per link. It makes a node or a link only when asked,
 * and keeps it, so the same node is the same object every time.
 */
export class CompactIndex {
  private readonly made = new Map<number, NodeInput>();
  private readonly madeLinks = new Map<number, LinkInput>();
  private linkedOrder: Uint32Array | null = null;
  private distinctLabels: string[] | null = null;
  private readonly valuesOf = new Map<string, ReadonlySet<string>>();

  constructor(
    readonly graph: CompactGraph,
    readonly datasetId: ImportedDatasetId,
    private readonly source: IndexSource,
  ) {}

  get nodeCount(): number {
    return this.graph.nodeCount;
  }

  /** The node's id in the file. */
  rawId(node: number): string {
    return compactNodeId(this.graph, node);
  }

  sceneId(node: number): string {
    return importedSceneId(this.datasetId, this.rawId(node));
  }

  /** The node's label, its id where it has none. */
  label(node: number): string {
    return nodeLabel(this.graph, node);
  }

  /** The node a scene id of this Dataset names, or -1. */
  indexOf(sceneId: string): number {
    const parsed = parseImportedSceneId(sceneId);
    if (!parsed || parsed.datasetId !== this.datasetId) return -1;
    return findNode(this.graph, parsed.rawId);
  }

  /** The node a raw id of the file names, or -1. */
  indexOfRaw(rawId: string): number {
    return findNode(this.graph, rawId);
  }

  /** The node as the Scene takes it, made once. */
  node(node: number): NodeInput {
    let made = this.made.get(node);
    if (!made) {
      made = this.source.makeNode(node);
      this.made.set(node, made);
    }
    return made;
  }

  /** How many nodes have been made so far: what the Dataset has handed out. */
  get madeCount(): number {
    return this.made.size;
  }

  /** The node as made, or made for this look only (a sample), so a scan never keeps them all. */
  peek(node: number): NodeInput {
    return this.made.get(node) ?? this.source.makeNode(node);
  }

  /** The value a match field reads on a node (`kind`, `label`, a property). */
  fieldValue(node: number, field: string): unknown {
    return this.source.fieldValue(node, field, () => this.peek(node));
  }

  degree(node: number): number {
    const { out, in: inward } = this.graph;
    return out.offsets[node + 1] - out.offsets[node] + inward.offsets[node + 1] - inward.offsets[node];
  }

  relationOf(link: number, kind: number): string | undefined {
    return this.source.relationOf(link, kind);
  }

  /** Each link of a node in file order, by numbers: no object is made. */
  forEachLink(node: number, visit: (neighbour: number, link: number, direction: "in" | "out", kind: number) => void): void {
    forEachLinkOf(this.graph, node, visit);
  }

  /** The scene id of link number `link`, which starts at `from`. */
  linkSceneId(link: number, from: number): string {
    return importedSceneId(this.datasetId, this.source.linkRawId(link, from));
  }

  /** The link as the Scene takes it, made once. */
  link(link: number, from: number, to: number, kind: number): LinkInput {
    let made = this.madeLinks.get(link);
    if (!made) {
      made = this.source.makeLink(link, from, to, kind);
      this.madeLinks.set(link, made);
    }
    return made;
  }

  /** A node's links as entries, in file order. */
  adjacentOf(node: number): Adjacent[] {
    const entries: Adjacent[] = [];
    this.forEachLink(node, (neighbour, link, direction, kind) => {
      const from = direction === "out" ? node : neighbour;
      entries.push({
        linkId: this.linkSceneId(link, from),
        neighborId: this.sceneId(neighbour),
        direction,
        relation: this.relationOf(link, kind),
      });
    });
    return entries;
  }

  /** Nodes whose lower-cased label is `key`, in file order. */
  withLabel(key: string): number[] {
    const order = this.graph.byLabel;
    const keyOf = (node: number) => this.label(node).toLowerCase();
    const found: number[] = [];
    for (let at = this.labelBound(key); at < order.length; at += 1) {
      const node = order[at];
      if (keyOf(node) !== key) break;
      found.push(node);
    }
    return found;
  }

  /** The first place in the label order whose lower-cased label is not below `key`. */
  labelBound(key: string): number {
    const order = this.graph.byLabel;
    let low = 0;
    let high = order.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.label(order[mid]).toLowerCase() < key) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  /** Every distinct lower-case label, sorted: worked out once, when asked. */
  get sortedLabels(): readonly string[] {
    if (!this.distinctLabels) {
      const labels: string[] = [];
      for (const node of this.graph.byLabel) {
        const key = this.label(node).toLowerCase();
        if (labels[labels.length - 1] !== key) labels.push(key);
      }
      this.distinctLabels = labels;
    }
    return this.distinctLabels;
  }

  *allSceneIds(): Generator<string> {
    for (let node = 0; node < this.graph.nodeCount; node += 1) yield this.sceneId(node);
  }

  /** Nodes with a link, in the order the links first name them (source, then target), as filed. */
  linked(): Uint32Array {
    if (!this.linkedOrder) {
      const { out } = this.graph;
      const ends = new Uint32Array(this.graph.linkCount * 2);
      for (let node = 0; node < this.graph.nodeCount; node += 1) {
        for (let at = out.offsets[node]; at < out.offsets[node + 1]; at += 1) {
          ends[out.links[at] * 2] = node;
          ends[out.links[at] * 2 + 1] = out.targets[at]!;
        }
      }
      const seen = new Uint8Array(this.graph.nodeCount);
      const order: number[] = [];
      for (const node of ends) {
        if (seen[node]) continue;
        seen[node] = 1;
        order.push(node);
      }
      this.linkedOrder = Uint32Array.from(order);
    }
    return this.linkedOrder;
  }

  *linkedSceneIds(): Generator<string> {
    for (const node of this.linked()) yield this.sceneId(node);
  }

  /** Every link's scene id, in the order the links were added; none is made. */
  *allLinkIds(): Generator<string> {
    for (const { link, from } of this.linkSlots()) yield this.linkSceneId(link, from);
  }

  /** Every link, made, in the order they were added: for a whole read of a small Dataset. */
  *allLinks(): Generator<{ link: LinkInput }> {
    const { out } = this.graph;
    for (const { link, from, slot } of this.linkSlots()) {
      yield { link: this.link(link, from, out.targets[slot], out.kinds[slot]) };
    }
  }

  /** The first `limit` links in the order they were added, made for this read only (a table's first rows), never kept. */
  *peekLinks(limit: number): Generator<LinkInput> {
    const { out } = this.graph;
    let read = 0;
    for (const { link, from, slot } of this.linkSlots()) {
      if (read >= limit) return;
      read += 1;
      yield this.madeLinks.get(link) ?? this.source.makeLink(link, from, out.targets[slot], out.kinds[slot]);
    }
  }

  /** Each link's number, the node it starts at and its slot in the out links, in link order. */
  private *linkSlots(): Generator<{ link: number; from: number; slot: number }> {
    const { out } = this.graph;
    const at = new Uint32Array(this.graph.linkCount);
    const from = new Uint32Array(this.graph.linkCount);
    for (let node = 0; node < this.graph.nodeCount; node += 1) {
      for (let slot = out.offsets[node]; slot < out.offsets[node + 1]; slot += 1) {
        at[out.links[slot]] = slot;
        from[out.links[slot]] = node;
      }
    }
    for (let link = 0; link < this.graph.linkCount; link += 1) yield { link, from: from[link], slot: at[link] };
  }

  linkBySceneId(sceneId: string): LinkInput | undefined {
    const parsed = parseImportedSceneId(sceneId);
    if (!parsed || parsed.datasetId !== this.datasetId) return undefined;
    const found = this.source.findLink(parsed.rawId);
    if (!found) return undefined;
    const { out } = this.graph;
    for (let slot = out.offsets[found.from]; slot < out.offsets[found.from + 1]; slot += 1) {
      if (out.links[slot] === found.link) return this.link(found.link, found.from, out.targets[slot], out.kinds[slot]);
    }
    return undefined;
  }

  valuesOfField(field: string): ReadonlySet<string> {
    let values = this.valuesOf.get(field);
    if (!values) {
      const gathered = new Set<string>();
      for (let node = 0; node < this.graph.nodeCount; node += 1) {
        const value = this.fieldValue(node, field);
        if (value !== null && value !== undefined && typeof value !== "object") gathered.add(String(value).toLowerCase());
      }
      values = gathered;
      this.valuesOf.set(field, values);
    }
    return values;
  }
}

/**
 * A Dataset's index (#268), as the connector reads it: Maps of its nodes, links and each node's links,
 * by scene id, that answer from the compact graph and make only what is read. `compact` reads the
 * same graph by node numbers. Plain data: copying it (`{ ...index }`) keeps every view working.
 */
export interface DatasetIndex {
  /** Scene id -> node, made on first ask. */
  nodes: ReadonlyMap<string, NodeInput>;
  /** Scene link id -> link, made on first ask. */
  links: ReadonlyMap<string, LinkInput>;
  /** Scene id -> its links in the order the file gave them; only nodes with a link have an entry. */
  adjacency: ReadonlyMap<string, readonly Adjacent[]>;
  /** Lower-case label -> scene ids, in file order: exact-name lookups by binary search. */
  byLabel: ReadonlyMap<string, readonly string[]>;
  /** Lower-case community name -> its display name and size (a Graphify file's). */
  communities: ReadonlyMap<string, { name: string; count: number }>;
  /** Every distinct lower-case label, sorted. */
  readonly sortedLabels: readonly string[];
  /**
   * Match field -> the lower-cased scalar values its nodes carry (`kind`, `label`, and every property
   * key; a key only ever seen as `null` maps to an empty set). A field's values are gathered the
   * first time it is asked about.
   */
  fieldValues: ReadonlyMap<string, ReadonlySet<string>>;
  /** The same graph by node numbers. */
  compact: CompactIndex;
}

/** The Map views of a compact index. */
export const datasetIndexOf = (
  compact: CompactIndex,
  communities: ReadonlyMap<string, { name: string; count: number }> = new Map(),
  fieldNames: readonly string[] = [],
): DatasetIndex => {
  const fields = new Set(fieldNames);
  return {
    nodes: new LazyMap(
      (key) => {
        const node = compact.indexOf(key);
        return node < 0 ? undefined : compact.node(node);
      },
      (key) => compact.indexOf(key) >= 0,
      () => compact.nodeCount,
      () => compact.allSceneIds(),
    ),
    links: new LazyMap(
      (key) => compact.linkBySceneId(key),
      (key) => compact.linkBySceneId(key) !== undefined,
      () => compact.graph.linkCount,
      () => compact.allLinkIds(),
    ),
    adjacency: new LazyMap(
      (key) => {
        const node = compact.indexOf(key);
        return node < 0 || compact.degree(node) === 0 ? undefined : compact.adjacentOf(node);
      },
      (key) => {
        const node = compact.indexOf(key);
        return node >= 0 && compact.degree(node) > 0;
      },
      () => compact.linked().length,
      () => compact.linkedSceneIds(),
    ),
    byLabel: new LazyMap(
      (key) => {
        const ids = compact.withLabel(key).map((node) => compact.sceneId(node));
        return ids.length > 0 ? ids : undefined;
      },
      (key) => compact.withLabel(key).length > 0,
      () => compact.sortedLabels.length,
      () => compact.sortedLabels,
    ),
    communities,
    get sortedLabels() {
      return compact.sortedLabels;
    },
    fieldValues: new LazyMap(
      (field) => (fields.has(field) ? compact.valuesOfField(field) : undefined),
      (field) => fields.has(field),
      () => fields.size,
      () => fields,
    ),
    compact,
  };
};

// ---------------------------------------------------------------------------------------------
// Files read with a Mapping

/** What a node-link read gives the index: its nodes and links, already read. */
export interface NodeLinkRecords<N, L> {
  nodes: readonly N[];
  links: readonly L[];
}

interface NodeRecord { id: string; label?: string | null }
interface LinkRecord { id?: string | null; source: string; target: string; type?: string | null }

/**
 * A compact graph of a node-link read, with the source that makes its nodes and links from the
 * read's own records. Kinds and relations stay on the records (a file may have more than 256 of
 * either); the compact graph holds ids, labels and who links to whom. `makeNode` and `makeLink`
 * turn a record into what the Scene takes.
 */
export const nodeLinkIndex = <N extends NodeRecord, L extends LinkRecord>(
  datasetId: ImportedDatasetId,
  records: NodeLinkRecords<N, L>,
  make: {
    node: (record: N) => NodeInput;
    link: (record: L) => LinkInput;
    fieldNames: readonly string[];
  },
  communities?: ReadonlyMap<string, { name: string; count: number }>,
): DatasetIndex => {
  const builder = new CompactGraphBuilder();
  const known = new Map<string, number>();
  // A repeated id is one node; the later record wins, as a Map would keep it.
  const recordOf: number[] = [];
  records.nodes.forEach((record, at) => {
    const id = String(record.id);
    const node = builder.addNode(id, "node", record.label ?? id);
    known.set(id, node);
    recordOf[node] = at;
  });
  const linkRecord: number[] = [];
  records.links.forEach((record, at) => {
    const from = known.get(String(record.source));
    const to = known.get(String(record.target));
    if (from === undefined || to === undefined) return;
    builder.addLink(from, to, "link");
    linkRecord.push(at);
  });
  const graph = builder.finish();
  let byLinkId: Map<string, number> | null = null;
  const nodeRecord = (node: number) => records.nodes[recordOf[node]];
  const source: IndexSource = {
    makeNode: (node) => make.node(nodeRecord(node)),
    fieldValue: (_node, field, made) => {
      const node = made();
      if (field === "kind") return node.type ?? null;
      if (field === "label") return node.label ?? null;
      return node.properties?.[field] ?? null;
    },
    fieldNames: () => make.fieldNames,
    relationOf: (link) => records.links[linkRecord[link]].type ?? undefined,
    linkRawId: (link) => String(records.links[linkRecord[link]].id),
    makeLink: (link) => make.link(records.links[linkRecord[link]]),
    findLink: (rawId) => {
      if (!byLinkId) {
        byLinkId = new Map();
        linkRecord.forEach((at, link) => byLinkId!.set(String(records.links[at].id), link));
      }
      const link = byLinkId.get(rawId);
      if (link === undefined) return null;
      const from = known.get(String(records.links[linkRecord[link]].source));
      return from === undefined ? null : { link, from };
    },
  };
  return datasetIndexOf(new CompactIndex(graph, datasetId, source), communities, make.fieldNames);
};

// ---------------------------------------------------------------------------------------------
// Lean proof maps

/** Between a link's start and its number in a proof map link's raw id: `Nat.succ_le#1234`. */
const MODULE_PREFIX = moduleNodeId("");

const LINK_NUMBER_MARK = "#";

/** The docs page and Wikidata id a Lean proof map's node carries as properties: only a declaration has a page, only a famous one an id. */
const leanNodeProperties = (graph: CompactGraph, node: number): Record<string, string> => {
  const properties: Record<string, string> = {};
  const qid = graph.wikidata?.[node];
  if (qid !== undefined) properties[LEAN_WIKIDATA_PROPERTY] = qid;
  const kind = nodeKindOf(graph, node);
  if (kind !== "topic" && kind !== "module") {
    // A declaration's page is its module's page at its name: the module is the node it is `in`.
    const docsRoot = typeof graph.meta?.docsRoot === "string" ? graph.meta.docsRoot : undefined;
    const { out } = graph;
    for (let slot = out.offsets[node]; slot < out.offsets[node + 1]; slot += 1) {
      const target = out.targets[slot];
      if (graph.linkKinds[out.kinds[slot]] === LEAN_CONTAINS && nodeKindOf(graph, target) === "module") {
        properties[LEAN_DOCS_PROPERTY] = leanDocsUrl(compactNodeId(graph, target).slice(MODULE_PREFIX.length), compactNodeId(graph, node), docsRoot);
        break;
      }
    }
  }
  return properties;
};

/**
 * The source of a Lean proof map's compact graph (`tools/lean-proofmap`): a node is its id, label
 * and kind, stamped like any imported node; a link is its kind (`in`, `imports`, `topic`, `is about`,
 * `proves with`), and a use (the last two) says whether it names its target outright in its
 * `explicit` property. A declaration's doc string and URL stay in the File (`readNodeRecord`).
 */
export const proofMapIndex = (
  datasetId: ImportedDatasetId,
  graph: CompactGraph,
  stamp: {
    datasetProperty: string;
    make: (input: { id: string; label: string; type: string; rawId: string; properties: Record<string, string> }) => NodeInput;
  },
): DatasetIndex => {
  const source: IndexSource = {
    makeNode: (node) =>
      stamp.make({
        id: importedSceneId(datasetId, compactNodeId(graph, node)),
        label: nodeLabel(graph, node),
        type: nodeKindOf(graph, node),
        rawId: compactNodeId(graph, node),
        properties: leanNodeProperties(graph, node),
      }),
    fieldValue: (node, field, made) => {
      switch (field) {
        case "kind":
          return nodeKindOf(graph, node);
        case "label":
          return nodeLabel(graph, node);
        case "externalId":
          return compactNodeId(graph, node);
        case LEAN_WIKIDATA_PROPERTY:
          return graph.wikidata?.[node] ?? null;
        case "sourceId":
        case stamp.datasetProperty:
          return datasetId;
        default:
          return made().properties?.[field] ?? null;
      }
    },
    fieldNames: () => ["label", "kind", "sourceId", "provenanceRunIds", stamp.datasetProperty, "externalId"],
    relationOf: (_link, kind) => graph.linkKinds[kind],
    linkRawId: (link, from) => `${compactNodeId(graph, from)}${LINK_NUMBER_MARK}${link}`,
    makeLink: (link, from, to, kind) => {
      const relation = graph.linkKinds[kind] ?? null;
      const isUse = relation !== null && LEAN_USE_RELATIONS.includes(relation);
      return {
        id: importedSceneId(datasetId, `${compactNodeId(graph, from)}${LINK_NUMBER_MARK}${link}`),
        source: importedSceneId(datasetId, compactNodeId(graph, from)),
        target: importedSceneId(datasetId, compactNodeId(graph, to)),
        type: relation,
        properties: {
          [stamp.datasetProperty]: datasetId,
          sourceId: datasetId,
          inferred: false,
          ...(isUse ? { [LEAN_EXPLICIT_PROPERTY]: isExplicitLink(graph, link) } : {}),
        },
      };
    },
    findLink: (rawId) => {
      const mark = rawId.lastIndexOf(LINK_NUMBER_MARK);
      if (mark <= 0) return null;
      const number = rawId.slice(mark + 1);
      if (!/^\d+$/.test(number)) return null;
      const from = findNode(graph, rawId.slice(0, mark));
      return from < 0 ? null : { link: Number(number), from };
    },
  };
  return datasetIndexOf(new CompactIndex(graph, datasetId, source), new Map(), source.fieldNames());
};
