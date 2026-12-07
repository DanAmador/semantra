/**
 * A graph held as typed arrays with integer node ids (#264), small enough for all of Mathlib
 * (332,629 declarations, about 10 million proof links: about 150 MB where node and link objects
 * would take several GB). Links are stored twice in CSR form, out and in, so neighbours both ways
 * are a slice; ids and labels are UTF-8 byte tables; two sorted permutations answer an exact id
 * lookup and a case-insensitive label prefix search by binary search.
 *
 * A `CompactGraph` is plain data (typed arrays, a few short string lists, numbers): a Worker builds
 * it and posts it to the page with its buffers in the transfer list ({@link compactGraphBuffers}),
 * so nothing is copied. Long text (a declaration's doc string, its URL) is not held: each node
 * keeps the byte range of the line it came from, and the File is read back there on demand
 * ({@link nodeLine}).
 *
 * Built two ways: from node and link arrays ({@link compactGraphFromNodeLink}), or from the Lean
 * proof map's NDJSON fed in byte chunks of any size ({@link createProofMapBuilder}), never as one
 * string. The proof map's format: `tools/lean-proofmap/README.md`.
 */

import { LEAN_IS_ABOUT, LEAN_PROVES_WITH } from "../adapters/ready/lean";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Strings as UTF-8 bytes; string `i` is `bytes[offsets[i]..offsets[i + 1])`. */
export interface StringTable {
  bytes: Uint8Array;
  offsets: Uint32Array;
}

/** One direction of links in CSR form: node `i`'s links are at `[offsets[i], offsets[i + 1])`. */
export interface Adjacency {
  offsets: Uint32Array;
  /** The node at the other end of each link. */
  targets: Uint32Array;
  /** Each link's kind, an index into {@link CompactGraph.linkKinds}. */
  kinds: Uint8Array;
  /**
   * Each link's number: the order it was added in, the same seen from either end. A node's links
   * are in that order, so its out and in links merge back into the order they were added.
   */
  links: Uint32Array;
}

export interface CompactGraph {
  nodeCount: number;
  linkCount: number;
  /** Each node's id, unique (a declaration's full name, a topic's id, `module:` + a module's name). */
  ids: StringTable;
  /** Each node's label; empty where it is the id. */
  labels: StringTable;
  /** Each node's kind, an index into `nodeKinds`. */
  nodeKind: Uint8Array;
  nodeKinds: string[];
  linkKinds: string[];
  out: Adjacency;
  in: Adjacency;
  /** Node indices in the order of their ids (JavaScript string order): exact lookup. */
  byId: Uint32Array;
  /** Node indices in the order of their labels lower-cased: prefix search. */
  byLabel: Uint32Array;
  /**
   * Where each node's line is in the file it was read from, in bytes (start, length without the
   * line break); start is -1 for a node that came from no line.
   */
  lineStart: Float64Array;
  lineLength: Uint32Array;
  /** Links dropped because an end was not in the graph (a proof map cut keeps only links within it). */
  unresolvedLinks: number;
  /** The file's `meta` line, when it had one. */
  meta: Record<string, unknown> | null;
  /**
   * A node's Wikidata id, by node number (a proof map's famous theorems: its `wikidata` link lines).
   * Absent where the file names none.
   */
  wikidata?: Record<number, string>;
  /**
   * A bit per link number ({@link Adjacency.links}; link `n` is bit `n & 7` of byte `n >> 3`): set
   * where a proof map's use names the declaration outright (`ex` in the export), clear where
   * elaboration put it there. Absent where no link is explicit.
   */
  explicit?: Uint8Array;
}

/** Whether link number `link` names its target outright (a proof map's explicit use). */
export const isExplicitLink = (graph: CompactGraph, link: number): boolean =>
  (((graph.explicit?.[link >> 3] ?? 0) >> (link & 7)) & 1) === 1;

/** A neighbour of a node, across one link. */
export interface Neighbour {
  node: number;
  kind: string;
}

// ---------------------------------------------------------------------------------------------
// Reading

export const stringAt = (table: StringTable, index: number): string =>
  decoder.decode(table.bytes.subarray(table.offsets[index]!, table.offsets[index + 1]!));

export const nodeId = (graph: CompactGraph, node: number): string => stringAt(graph.ids, node);

/** A node's label, its id where it has none of its own. */
export const nodeLabel = (graph: CompactGraph, node: number): string =>
  graph.labels.offsets[node] === graph.labels.offsets[node + 1] ? nodeId(graph, node) : stringAt(graph.labels, node);

export const nodeKindOf = (graph: CompactGraph, node: number): string => graph.nodeKinds[graph.nodeKind[node]!]!;

/** Calls `visit` for each link of `node` in one direction, allocating nothing. */
export const forEachNeighbour = (
  adjacency: Adjacency,
  node: number,
  visit: (neighbour: number, kind: number) => void,
): void => {
  const end = adjacency.offsets[node + 1]!;
  for (let at = adjacency.offsets[node]!; at < end; at += 1) visit(adjacency.targets[at]!, adjacency.kinds[at]!);
};

const neighboursIn = (graph: CompactGraph, adjacency: Adjacency, node: number): Neighbour[] => {
  const found: Neighbour[] = [];
  forEachNeighbour(adjacency, node, (neighbour, kind) => found.push({ node: neighbour, kind: graph.linkKinds[kind]! }));
  return found;
};

/** The nodes `node` links to (a declaration: what it uses, its module). */
export const outNeighbours = (graph: CompactGraph, node: number): Neighbour[] => neighboursIn(graph, graph.out, node);

/** The nodes that link to `node` (a declaration: what uses it). */
export const inNeighbours = (graph: CompactGraph, node: number): Neighbour[] => neighboursIn(graph, graph.in, node);

export const outDegree = (graph: CompactGraph, node: number): number =>
  graph.out.offsets[node + 1]! - graph.out.offsets[node]!;

export const inDegree = (graph: CompactGraph, node: number): number =>
  graph.in.offsets[node + 1]! - graph.in.offsets[node]!;

/** The first position in `order` whose key is not below `target`. */
const lowerBound = (order: Uint32Array, keyOf: (node: number) => string, target: string): number => {
  let low = 0;
  let high = order.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (keyOf(order[mid]!) < target) low = mid + 1;
    else high = mid;
  }
  return low;
};

/** The node with this id, or -1. */
export const findNode = (graph: CompactGraph, id: string): number => {
  const at = lowerBound(graph.byId, (node) => nodeId(graph, node), id);
  const node = graph.byId[at];
  return node !== undefined && nodeId(graph, node) === id ? node : -1;
};

/** Nodes whose label starts with `prefix`, any case, in label order; at most `limit`. */
export const searchLabels = (graph: CompactGraph, prefix: string, limit = 20): number[] => {
  const folded = prefix.toLowerCase();
  const keyOf = (node: number) => nodeLabel(graph, node).toLowerCase();
  const found: number[] = [];
  for (let at = lowerBound(graph.byLabel, keyOf, folded); at < graph.byLabel.length && found.length < limit; at += 1) {
    const node = graph.byLabel[at]!;
    if (!keyOf(node).startsWith(folded)) break;
    found.push(node);
  }
  return found;
};

/** The byte range of the line `node` came from (`file.slice(start, end)`), or null. */
export const nodeLine = (graph: CompactGraph, node: number): { start: number; end: number } | null => {
  const start = graph.lineStart[node]!;
  return start < 0 ? null : { start, end: start + graph.lineLength[node]! };
};

const typedArraysOf = (graph: CompactGraph): ArrayBufferView[] => [
  graph.ids.bytes,
  graph.ids.offsets,
  graph.labels.bytes,
  graph.labels.offsets,
  graph.nodeKind,
  graph.out.offsets,
  graph.out.targets,
  graph.out.kinds,
  graph.out.links,
  graph.in.offsets,
  graph.in.targets,
  graph.in.kinds,
  graph.in.links,
  graph.byId,
  graph.byLabel,
  graph.lineStart,
  graph.lineLength,
  ...(graph.explicit ? [graph.explicit] : []),
];

/** What the graph's arrays take, in bytes (the short string lists aside). */
export const compactGraphBytes = (graph: CompactGraph): number =>
  typedArraysOf(graph).reduce((sum, array) => sum + array.byteLength, 0);

/** The graph's buffers, each once: a Worker's transfer list, so the page gets them without a copy. */
export const compactGraphBuffers = (graph: CompactGraph): ArrayBuffer[] => [
  ...new Set(typedArraysOf(graph).map((array) => array.buffer as ArrayBuffer)),
];

// ---------------------------------------------------------------------------------------------
// Building

/** A typed array that grows; `done` returns one of exactly its length, on a buffer of its own. */
class Growing<A extends Uint8Array | Uint32Array | Float64Array> {
  length = 0;
  constructor(
    private array: A,
    private readonly make: (size: number) => A,
  ) {}
  push(value: number): void {
    if (this.length === this.array.length) {
      const bigger = this.make(Math.max(16, this.array.length * 2));
      bigger.set(this.array);
      this.array = bigger;
    }
    this.array[this.length] = value;
    this.length += 1;
  }
  pushAll(values: Uint8Array): void {
    while (this.length + values.length > this.array.length) {
      const bigger = this.make(Math.max(16, this.array.length * 2));
      bigger.set(this.array);
      this.array = bigger;
    }
    this.array.set(values, this.length);
    this.length += values.length;
  }
  view(): A {
    return this.array.subarray(0, this.length) as A;
  }
  done(): A {
    return this.array.slice(0, this.length) as A;
  }
}

const growingU8 = () => new Growing(new Uint8Array(1024), (size) => new Uint8Array(size));
const growingU32 = () => new Growing(new Uint32Array(1024), (size) => new Uint32Array(size));
const growingF64 = () => new Growing(new Float64Array(1024), (size) => new Float64Array(size));

/** Strings interned to a byte: node and link kinds (at most 256 of each). */
class Interned {
  readonly names: string[] = [];
  private readonly index = new Map<string, number>();
  constructor(private readonly what: string) {}
  of(name: string): number {
    let at = this.index.get(name);
    if (at === undefined) {
      if (this.names.length === 256) throw new Error(`A compact graph holds at most 256 ${this.what}.`);
      at = this.names.length;
      this.names.push(name);
      this.index.set(name, at);
    }
    return at;
  }
}

const stringTableOf = (strings: readonly string[]): StringTable => {
  const bytes = growingU8();
  const offsets = new Uint32Array(strings.length + 1);
  strings.forEach((text, index) => {
    bytes.pushAll(encoder.encode(text));
    offsets[index + 1] = bytes.length;
  });
  return { bytes: bytes.done(), offsets };
};

/** Links grouped by one end: counting sort of `(from, to, kind)` triples by `from`. */
const adjacencyOf = (nodeCount: number, from: Uint32Array, to: Uint32Array, kinds: Uint8Array): Adjacency => {
  const offsets = new Uint32Array(nodeCount + 1);
  for (let link = 0; link < from.length; link += 1) offsets[from[link]! + 1]! += 1;
  for (let node = 0; node < nodeCount; node += 1) offsets[node + 1]! += offsets[node]!;
  const fill = offsets.slice(0, nodeCount);
  const targets = new Uint32Array(from.length);
  const linkKinds = new Uint8Array(from.length);
  const links = new Uint32Array(from.length);
  for (let link = 0; link < from.length; link += 1) {
    const at = fill[from[link]!]!;
    fill[from[link]!] = at + 1;
    targets[at] = to[link]!;
    linkKinds[at] = kinds[link]!;
    links[at] = link;
  }
  return { offsets, targets, kinds: linkKinds, links };
};

const sortedBy = (keys: readonly string[]): Uint32Array =>
  Uint32Array.from(keys, (_, index) => index).sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));

/**
 * Collects nodes and links, then lays them out as a {@link CompactGraph}. A link may name an end
 * by id before that node is added; it is resolved in `finish`, and dropped (counted) if the node
 * never comes.
 */
export class CompactGraphBuilder {
  private readonly ids: string[] = [];
  private readonly labels: string[] = [];
  private readonly byId = new Map<string, number>();
  private readonly nodeKind = growingU8();
  private readonly nodeKinds = new Interned("node kinds");
  private readonly linkKinds = new Interned("link kinds");
  private readonly lineStart = growingF64();
  private readonly lineLength = growingU32();
  private readonly from = growingU32();
  private readonly to = growingU32();
  private readonly kind = growingU8();
  /** A bit per link number, grown only as far as the last explicit link. */
  private readonly explicit = growingU8();
  private readonly pending: { from: number | string; to: number | string; kind: number; explicit: boolean }[] = [];
  private unresolved = 0;
  meta: Record<string, unknown> | null = null;
  /** A Wikidata id per node number, set by the reader of a file that names them. */
  readonly wikidata: Record<number, string> = {};

  /** The node with this id, or -1 when none has been added. */
  nodeOf(id: string): number {
    return this.byId.get(id) ?? -1;
  }

  get nodeCount(): number {
    return this.ids.length;
  }

  /** Adds a node, or returns the one already added with this id. */
  addNode(id: string, kind: string, label = "", line?: { start: number; length: number }): number {
    const known = this.byId.get(id);
    if (known !== undefined) return known;
    const node = this.ids.length;
    this.ids.push(id);
    this.labels.push(label === id ? "" : label);
    this.byId.set(id, node);
    this.nodeKind.push(this.nodeKinds.of(kind));
    this.lineStart.push(line ? line.start : -1);
    this.lineLength.push(line ? line.length : 0);
    return node;
  }

  /**
   * Adds a link between two nodes, each given by index or by id (resolved in `finish`); `explicit`
   * marks a use that names its target outright ({@link CompactGraph.explicit}).
   */
  addLink(from: number | string, to: number | string, kind: string, explicit = false): void {
    const kindIndex = this.linkKinds.of(kind);
    const fromNode = typeof from === "number" ? from : this.byId.get(from);
    const toNode = typeof to === "number" ? to : this.byId.get(to);
    if (fromNode !== undefined && toNode !== undefined) this.push(fromNode, toNode, kindIndex, explicit);
    else this.pending.push({ from, to, kind: kindIndex, explicit });
  }

  /** Counts a link dropped before it reached the builder (its end is not in the graph). */
  dropLink(): void {
    this.unresolved += 1;
  }

  private push(from: number, to: number, kind: number, explicit: boolean): void {
    this.from.push(from);
    this.to.push(to);
    this.kind.push(kind);
    if (!explicit) return;
    const link = this.from.length - 1;
    while (this.explicit.length <= link >> 3) this.explicit.push(0);
    this.explicit.view()[link >> 3]! |= 1 << (link & 7);
  }

  /** The explicit bits, one byte per eight links of all `linkCount`. */
  private explicitBits(linkCount: number): Uint8Array {
    const bits = new Uint8Array((linkCount + 7) >> 3);
    bits.set(this.explicit.view());
    return bits;
  }

  finish(): CompactGraph {
    const resolve = (end: number | string) => (typeof end === "number" ? end : this.byId.get(end));
    for (const link of this.pending) {
      const from = resolve(link.from);
      const to = resolve(link.to);
      if (from === undefined || to === undefined) this.unresolved += 1;
      else this.push(from, to, link.kind, link.explicit);
    }
    this.pending.length = 0;
    const nodeCount = this.ids.length;
    const from = this.from.view();
    const to = this.to.view();
    const kinds = this.kind.view();
    return {
      nodeCount,
      linkCount: from.length,
      ids: stringTableOf(this.ids),
      labels: stringTableOf(this.labels),
      nodeKind: this.nodeKind.done(),
      nodeKinds: [...this.nodeKinds.names],
      linkKinds: [...this.linkKinds.names],
      out: adjacencyOf(nodeCount, from, to, kinds),
      in: adjacencyOf(nodeCount, to, from, kinds),
      byId: sortedBy(this.ids),
      byLabel: sortedBy(this.labels.map((label, node) => (label || this.ids[node]!).toLowerCase())),
      lineStart: this.lineStart.done(),
      lineLength: this.lineLength.done(),
      unresolvedLinks: this.unresolved,
      meta: this.meta,
      ...(Object.keys(this.wikidata).length > 0 ? { wikidata: this.wikidata } : {}),
      ...(this.explicit.length > 0 ? { explicit: this.explicitBits(from.length) } : {}),
    };
  }
}

export interface NodeLinkInput {
  nodes: readonly { id: string; label?: string; kind?: string }[];
  links: readonly { source: string; target: string; kind?: string }[];
}

/** A graph from node and link arrays; a link to an id not among the nodes is dropped (counted). */
export const compactGraphFromNodeLink = (input: NodeLinkInput): CompactGraph => {
  const builder = new CompactGraphBuilder();
  for (const node of input.nodes) builder.addNode(node.id, node.kind ?? "node", node.label ?? "");
  for (const link of input.links) builder.addLink(link.source, link.target, link.kind ?? "link");
  return builder.finish();
};

// ---------------------------------------------------------------------------------------------
// NDJSON

const NEWLINE = 10;
const CARRIAGE_RETURN = 13;

/**
 * Splits bytes fed in chunks of any size into lines, without making one string of the file: each
 * line is decoded on its own, with where it starts in the file, in bytes. A chunk may end inside a
 * line or inside a character; the rest waits for the next chunk.
 */
export class NdjsonLines {
  private readonly carry = growingU8();
  private carryStart = 0;
  private read = 0;
  constructor(private readonly onLine: (text: string, start: number, length: number) => void) {}

  push(chunk: Uint8Array): void {
    let from = 0;
    for (let newline = chunk.indexOf(NEWLINE); newline !== -1; newline = chunk.indexOf(NEWLINE, from)) {
      if (this.carry.length > 0) {
        this.carry.pushAll(chunk.subarray(from, newline));
        this.emit(this.carry.view(), this.carryStart);
        this.carry.length = 0;
      } else {
        this.emit(chunk.subarray(from, newline), this.read + from);
      }
      from = newline + 1;
    }
    if (from < chunk.length) {
      if (this.carry.length === 0) this.carryStart = this.read + from;
      this.carry.pushAll(chunk.subarray(from));
    }
    this.read += chunk.length;
  }

  /** The last line, when the file does not end with a line break. */
  end(): void {
    if (this.carry.length > 0) this.emit(this.carry.view(), this.carryStart);
    this.carry.length = 0;
  }

  private emit(bytes: Uint8Array, start: number): void {
    const length = bytes.length > 0 && bytes[bytes.length - 1] === CARRIAGE_RETURN ? bytes.length - 1 : bytes.length;
    if (length === 0) return;
    this.onLine(decoder.decode(bytes.subarray(0, length)), start, length);
  }
}

/** A proof map line that is not JSON. */
export class NdjsonParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NdjsonParseError";
  }
}

const idList = (value: unknown): number[] => (Array.isArray(value) ? (value as number[]) : []);

/** How a declaration uses another: where the name appears (statement, proof, explicitly). */
const STATEMENT = 1;
const PROOF = 2;
const EXPLICIT = 4;
/** A use's link: `is about` when the statement names it, `proves with` when only the proof does. */
const usesKind = (flags: number): string => (flags & STATEMENT ? LEAN_IS_ABOUT : LEAN_PROVES_WITH);

/** The id a module's node takes: module names may also be declaration names. */
export const moduleNodeId = (name: string): string => `module:${name}`;

/**
 * Builds a {@link CompactGraph} from the Lean proof map's NDJSON (`tools/lean-proofmap/README.md`),
 * fed as byte chunks of any size. Nodes: each topic (id, label; `in` its parent), each module
 * (`module:` + name; `in` its folder topic, `imports` the modules it imports that are in the
 * file), each declaration (its full name, kind as Lean says; `in` its module, `topic` to the topics
 * that name it). `uses` lines become links from the declaration to each one it uses: `is about`
 * where its statement names it, `proves with` where only its proof does; one named outright (`ex`)
 * is marked in {@link CompactGraph.explicit}. A declaration's Wikidata id (`link` lines) is kept
 * in {@link CompactGraph.wikidata}.
 */
export const createProofMapBuilder = () => {
  const builder = new CompactGraphBuilder();
  // Declarations are numbered in file order; uses lines name them by that number.
  const nodeOfDecl = growingU32();
  const NO_NODE = 0xffffffff;
  let lineNumber = 0;

  const declNode = (declId: number): number => {
    const view = nodeOfDecl.view();
    return declId < view.length ? view[declId]! : NO_NODE;
  };

  const onRecord = (record: Record<string, unknown>, start: number, length: number) => {
    const line = { start, length };
    switch (record.t) {
      case "meta":
        builder.meta = record;
        break;
      case "topic": {
        const id = String(record.id);
        const node = builder.addNode(id, "topic", String(record.label ?? id), line);
        if (typeof record.parent === "string") builder.addLink(node, record.parent, "in");
        break;
      }
      case "module": {
        const name = String(record.name);
        const node = builder.addNode(moduleNodeId(name), "module", name, line);
        if (typeof record.folder === "string") builder.addLink(node, record.folder, "in");
        for (const imported of Array.isArray(record.imports) ? record.imports : []) {
          builder.addLink(node, moduleNodeId(String(imported)), "imports");
        }
        break;
      }
      case "decl": {
        const node = builder.addNode(String(record.name), String(record.kind ?? "decl"), "", line);
        const declId = Number(record.id);
        while (nodeOfDecl.length <= declId) nodeOfDecl.push(NO_NODE);
        nodeOfDecl.view()[declId] = node;
        if (typeof record.module === "string") builder.addLink(node, moduleNodeId(record.module), "in");
        break;
      }
      case "uses": {
        const from = declNode(Number(record.id));
        const flags = new Map<number, number>();
        const mark = (ids: number[], flag: number) => {
          for (const id of ids) flags.set(id, (flags.get(id) ?? 0) | flag);
        };
        mark(idList(record.stmt), STATEMENT);
        mark(idList(record.proof), PROOF);
        mark(idList(record.ex), EXPLICIT);
        for (const [declId, flag] of flags) {
          const to = declNode(declId);
          if (from === NO_NODE || to === NO_NODE) builder.dropLink();
          else builder.addLink(from, to, usesKind(flag), (flag & EXPLICIT) !== 0);
        }
        break;
      }
      case "link":
        if (record.rel === "topic" && typeof record.decl === "string" && typeof record.topic === "string") {
          builder.addLink(record.decl, record.topic, "topic");
        }
        else if (record.rel === "wikidata" && typeof record.decl === "string" && typeof record.qid === "string") {
          // A declaration's famous-theorem id: the first line to name it wins (1000.yaml comes before crossrefs).
          const node = builder.nodeOf(record.decl);
          if (node >= 0 && builder.wikidata[node] === undefined) builder.wikidata[node] = record.qid;
        }
        break;
      default:
        break;
    }
  };

  const lines = new NdjsonLines((text, start, length) => {
    lineNumber += 1;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      throw new NdjsonParseError(`Line ${lineNumber} is not valid JSON.`);
    }
    if (typeof record === "object" && record !== null) onRecord(record as Record<string, unknown>, start, length);
  });

  return {
    push: (chunk: Uint8Array) => lines.push(chunk),
    finish: (): CompactGraph => {
      lines.end();
      return builder.finish();
    },
  };
};

/** A proof map's NDJSON, given as byte chunks, read into a {@link CompactGraph}. */
export const compactGraphFromProofMap = (chunks: Iterable<Uint8Array>): CompactGraph => {
  const build = createProofMapBuilder();
  for (const chunk of chunks) build.push(chunk);
  return build.finish();
};
