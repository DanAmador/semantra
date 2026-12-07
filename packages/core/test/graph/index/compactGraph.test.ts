// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { LEAN_USE_RELATIONS, mostUsedDeclarations } from "../../../src/graph/adapters/ready/lean";
import {
  compactGraphBuffers,
  compactGraphBytes,
  compactGraphFromNodeLink,
  compactGraphFromProofMap,
  createProofMapBuilder,
  findNode,
  inDegree,
  inNeighbours,
  isExplicitLink,
  moduleNodeId,
  nodeId,
  nodeKindOf,
  nodeLabel,
  nodeLine,
  NdjsonLines,
  NdjsonParseError,
  outNeighbours,
  searchLabels,
  type CompactGraph,
} from "../../../src/graph/index/compactGraph";

const bytes = (text: string) => new TextEncoder().encode(text);

/** `text` cut into chunks of `size` bytes (cuts fall inside lines and inside characters). */
const chunksOf = (data: Uint8Array, size: number): Uint8Array[] => {
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += size) chunks.push(data.subarray(at, at + size));
  return chunks;
};

/** One line of the export, as far as the most-used count reads it. */
interface Line {
  t: string;
  id: number;
  name: string;
  stmt?: number[];
  proof?: number[];
  ex?: number[];
}

const ids = (graph: CompactGraph, nodes: number[]) => nodes.map((node) => nodeId(graph, node));
const neighbourIds = (graph: CompactGraph, list: { node: number; kind: string }[]) =>
  list.map(({ node, kind }) => `${kind} ${nodeId(graph, node)}`).sort();

/** A small proof map in the export's format (tools/lean-proofmap/README.md). */
const PROOF_MAP = [
  { t: "meta", source: "mathlib4", cut: "test" },
  { t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null, source: "folders" },
  { t: "topic", id: "folder:Mathlib.Logic", label: "Logic", parent: "folder:Mathlib", source: "folders" },
  { t: "topic", id: "overview:Logic/Negation", label: "negation", parent: null, source: "overview" },
  // A declaration before its module's line, as the export writes some.
  { t: "decl", id: 0, kind: "theorem", module: "Mathlib.Logic.Basic", name: "not_not", doc: "Double negation: `¬¬a ↔ a`.", url: "u0" },
  { t: "module", name: "Mathlib.Logic.Basic", folder: "folder:Mathlib.Logic", imports: ["Init", "Mathlib.Logic.Core"] },
  { t: "module", name: "Mathlib.Logic.Core", folder: "folder:Mathlib.Logic", imports: [] },
  { t: "decl", id: 1, kind: "def", module: "Mathlib.Logic.Core", name: "Not", doc: null, url: "u1" },
  { t: "decl", id: 2, kind: "theorem", module: "Mathlib.Logic.Basic", name: "α_lemma", doc: null, url: "u2" },
  { t: "uses", id: 0, stmt: [1], proof: [1, 2], ex: [1] },
  { t: "uses", id: 2, stmt: [], proof: [1, 99], ex: [] },
  { t: "link", rel: "topic", topic: "overview:Logic/Negation", label: "negation", decl: "Not" },
  { t: "link", rel: "wikidata", qid: "Q190558", key: "neg", title: null, decl: "Not", source: "1000.yaml" },
]
  .map((record) => JSON.stringify(record))
  .join("\n");

describe("compactGraphFromNodeLink", () => {
  const graph = compactGraphFromNodeLink({
    nodes: [
      { id: "a", label: "Apple", kind: "fruit" },
      { id: "b", label: "Banana", kind: "fruit" },
      { id: "c", kind: "tree" },
    ],
    links: [
      { source: "a", target: "b", kind: "next" },
      { source: "a", target: "c", kind: "grows" },
      { source: "b", target: "c", kind: "grows" },
      { source: "a", target: "missing" },
    ],
  });

  it("answers neighbours both ways", () => {
    expect(graph.nodeCount).toBe(3);
    expect(graph.linkCount).toBe(3);
    expect(neighbourIds(graph, outNeighbours(graph, findNode(graph, "a")))).toEqual(["grows c", "next b"]);
    expect(neighbourIds(graph, inNeighbours(graph, findNode(graph, "c")))).toEqual(["grows a", "grows b"]);
    expect(inNeighbours(graph, findNode(graph, "a"))).toEqual([]);
    expect(graph.unresolvedLinks).toBe(1);
  });

  it("looks names up exactly and by label prefix, any case", () => {
    expect(findNode(graph, "b")).toBe(1);
    expect(findNode(graph, "B")).toBe(-1);
    expect(findNode(graph, "zz")).toBe(-1);
    expect(nodeLabel(graph, 2)).toBe("c");
    expect(nodeKindOf(graph, 0)).toBe("fruit");
    expect(ids(graph, searchLabels(graph, "BAN"))).toEqual(["b"]);
    expect(ids(graph, searchLabels(graph, ""))).toEqual(["a", "b", "c"]);
    expect(ids(graph, searchLabels(graph, "", 2))).toEqual(["a", "b"]);
    expect(searchLabels(graph, "x")).toEqual([]);
  });
});

describe("createProofMapBuilder", () => {
  const data = bytes(PROOF_MAP);
  const graph = compactGraphFromProofMap([data]);

  it("reads topics, modules and declarations as nodes and their links both ways", () => {
    expect(graph.nodeCount).toBe(8);
    expect(graph.meta).toMatchObject({ source: "mathlib4" });
    const notNot = findNode(graph, "not_not");
    const not = findNode(graph, "Not");
    expect(nodeKindOf(graph, notNot)).toBe("theorem");
    expect(neighbourIds(graph, outNeighbours(graph, notNot))).toEqual([
      "in module:Mathlib.Logic.Basic",
      "is about Not",
      "proves with α_lemma",
    ]);
    expect(neighbourIds(graph, inNeighbours(graph, not))).toEqual([
      "is about not_not",
      "proves with α_lemma",
    ]);
    expect(neighbourIds(graph, outNeighbours(graph, not))).toEqual([
      "in module:Mathlib.Logic.Core",
      "topic overview:Logic/Negation",
    ]);
    const basic = findNode(graph, moduleNodeId("Mathlib.Logic.Basic"));
    expect(nodeLabel(graph, basic)).toBe("Mathlib.Logic.Basic");
    expect(neighbourIds(graph, outNeighbours(graph, basic))).toEqual([
      "imports module:Mathlib.Logic.Core",
      "in folder:Mathlib.Logic",
    ]);
    expect(neighbourIds(graph, inNeighbours(graph, findNode(graph, "folder:Mathlib")))).toEqual(["in folder:Mathlib.Logic"]);
    // `Init` is not in the file; declaration 99 neither.
    expect(graph.unresolvedLinks).toBe(2);
  });

  it("names a use by where it appears, and keeps whether it was named outright as a flag on the link", () => {
    const explicitOut = (from: string) =>
      outNeighbours(graph, findNode(graph, from)).map(({ node, kind }, at) => {
        const link = graph.out.links[graph.out.offsets[findNode(graph, from)]! + at]!;
        return `${kind} ${nodeId(graph, node)} ${isExplicitLink(graph, link) ? "explicit" : "implicit"}`;
      });
    // not_not's statement and proof name Not outright; its proof alone uses α_lemma, not by name.
    expect(explicitOut("not_not").sort()).toEqual(["in module:Mathlib.Logic.Basic implicit", "is about Not explicit", "proves with α_lemma implicit"]);
    expect(explicitOut("α_lemma").sort()).toEqual(["in module:Mathlib.Logic.Basic implicit", "proves with Not implicit"]);
    expect(graph.linkKinds.some((kind) => kind.startsWith("uses"))).toBe(false);
    // A graph with no explicit use carries no flags.
    expect(compactGraphFromNodeLink({ nodes: [{ id: "a" }], links: [{ source: "a", target: "a" }] }).explicit).toBeUndefined();
  });

  it("finds declarations by name and by label prefix", () => {
    expect(nodeId(graph, findNode(graph, "α_lemma"))).toBe("α_lemma");
    expect(ids(graph, searchLabels(graph, "NOT"))).toEqual(["Not", "not_not"]);
    expect(ids(graph, searchLabels(graph, "neg"))).toEqual(["overview:Logic/Negation"]);
  });

  it("keeps each node's line range, so its doc string is read back from the file", () => {
    const line = nodeLine(graph, findNode(graph, "not_not"))!;
    const record = JSON.parse(new TextDecoder().decode(data.subarray(line.start, line.end))) as { doc: string };
    expect(record.doc).toBe("Double negation: `¬¬a ↔ a`.");
  });

  it("builds the same index from chunks smaller than one line, cut inside characters", () => {
    for (const size of [1, 3, 7, 64]) {
      expect(compactGraphFromProofMap(chunksOf(data, size))).toEqual(graph);
    }
    // Windows line breaks and a final line break change nothing but the byte offsets.
    const crlf = compactGraphFromProofMap(chunksOf(bytes(`${PROOF_MAP.replace(/\n/g, "\r\n")}\r\n`), 5));
    expect({ ...crlf, lineStart: null }).toEqual({ ...graph, lineStart: null });
  });

  it("says which line is not JSON", () => {
    const build = createProofMapBuilder();
    expect(() => build.push(bytes('{"t":"meta"}\n{oops\n'))).toThrow(new NdjsonParseError("Line 2 is not valid JSON."));
  });

  it("hands every buffer over once", () => {
    const buffers = compactGraphBuffers(graph);
    expect(new Set(buffers).size).toBe(buffers.length);
    expect(buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0)).toBe(compactGraphBytes(graph));
  });
});

describe("NdjsonLines", () => {
  it("gives each line with its byte start, a last line without a break included", () => {
    const seen: [string, number, number][] = [];
    const lines = new NdjsonLines((text, start, length) => seen.push([text, start, length]));
    for (const chunk of chunksOf(bytes("ab\n\nαβ\nlast"), 2)) lines.push(chunk);
    lines.end();
    expect(seen).toEqual([
      ["ab", 0, 2],
      ["αβ", 4, 4],
      ["last", 9, 4],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Real data: the files the Lean export writes (tools/lean-proofmap, gitignored). A worktree lacks
// them, so they are looked for at LEAN_PROOFMAP_OUT, else in the main checkout's out folder.

const proofMapOut = (): string | null => {
  if (process.env.LEAN_PROOFMAP_OUT) return process.env.LEAN_PROOFMAP_OUT;
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: __dirname,
      encoding: "utf8",
    }).trim();
    return join(dirname(resolve(common)), "tools/lean-proofmap/out");
  } catch {
    return null;
  }
};

/** A file read in 4 MB chunks, as the read Worker reads a dropped File. */
function* fileChunks(path: string, size = 4 * 1024 * 1024): Generator<Uint8Array> {
  const fd = openSync(path, "r");
  try {
    const buffer = new Uint8Array(size);
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) yield buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

const realFile = (name: string): string | null => {
  const out = proofMapOut();
  const path = out ? join(out, name) : null;
  return path && existsSync(path) ? path : null;
};

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const report = (name: string, path: string, graph: CompactGraph, ms: number) => {
  console.log(
    `[compactGraph] ${name}: ${graph.nodeCount} nodes, ${graph.linkCount} links, ` +
      `${compactGraphBytes(graph)} bytes (${mb(compactGraphBytes(graph))}) from a ${mb(statSync(path).size)} file ` +
      `in ${Math.round(ms)} ms; ${graph.unresolvedLinks} links left out`,
  );
};

const tenK = realFile("mathlib-proofmap-10k.ndjson");
if (!tenK) console.log("[compactGraph] skipped the real-data test: no mathlib-proofmap-10k.ndjson (run tools/lean-proofmap/export.sh)");

describe.skipIf(!tenK)("the 10k Mathlib proof map", () => {
  it("builds, answers both ways and finds names", () => {
    const started = performance.now();
    const graph = compactGraphFromProofMap(fileChunks(tenK!));
    report("mathlib-proofmap-10k", tenK!, graph, performance.now() - started);

    expect(graph.nodeKinds).toEqual(expect.arrayContaining(["topic", "module", "theorem", "def"]));
    expect(graph.linkCount).toBeGreaterThan(10_000);
    // Every link stored twice, the same count each way.
    expect(graph.out.targets.length).toBe(graph.linkCount);
    expect(graph.in.targets.length).toBe(graph.linkCount);

    // The most-used declaration, found by its name again.
    let used = -1;
    for (let node = 0; node < graph.nodeCount; node += 1) {
      if (graph.lineStart[node]! >= 0 && graph.nodeKinds[graph.nodeKind[node]!] === "theorem") {
        if (used < 0 || inDegree(graph, node) > inDegree(graph, used)) used = node;
      }
    }
    const name = nodeId(graph, used);
    console.log(`[compactGraph] most-used theorem in the 10k cut: ${name}, used by ${inDegree(graph, used)}`);
    expect(findNode(graph, name)).toBe(used);
    const usedBy = inNeighbours(graph, used).filter(({ kind }) => LEAN_USE_RELATIONS.includes(kind));
    expect(usedBy.length).toBeGreaterThan(10);
    // A use seen from the user's side is the same link seen from the other.
    expect(outNeighbours(graph, usedBy[0]!.node).some(({ node }) => node === used)).toBe(true);
    expect(searchLabels(graph, name.toUpperCase().slice(0, 4))).not.toEqual([]);
    expect(findNode(graph, "Nat.succ_le_of_lt.no.such")).toBe(-1);

    // The doc string is read back from the file at the declaration's line.
    const line = nodeLine(graph, used)!;
    const raw = new Uint8Array(line.end - line.start);
    const fd = openSync(tenK!, "r");
    readSync(fd, raw, 0, raw.length, line.start);
    closeSync(fd);
    expect(JSON.parse(new TextDecoder().decode(raw))).toMatchObject({ t: "decl", name });

    // Fed in chunks smaller than one line, the same index.
    expect(compactGraphFromProofMap(fileChunks(tenK!, 1000))).toEqual(graph);
    // About a second alone; generous for a loaded machine.
  }, 60_000);

  // #281: a use reads `is about` (the statement names it) or `proves with` (only the proof does).
  // The counts below are the old `uses:` variants of this file, added up before the rename.
  it("names every use is about or proves with, with explicit as a flag, and none uses:", () => {
    const graph = compactGraphFromProofMap(fileChunks(tenK!));
    const counts = new Map<string, number>();
    let explicit = 0;
    for (let slot = 0; slot < graph.linkCount; slot += 1) {
      const kind = graph.linkKinds[graph.out.kinds[slot]!]!;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      if (isExplicitLink(graph, graph.out.links[slot]!)) {
        expect(LEAN_USE_RELATIONS).toContain(kind);
        explicit += 1;
      }
    }
    console.log(`[compactGraph] 10k link kinds: ${JSON.stringify(Object.fromEntries(counts))}; ${explicit} named outright`);
    expect(new Set(graph.linkKinds)).toEqual(new Set(["in", "topic", "imports", "is about", "proves with"]));
    expect(graph.linkKinds.filter((kind) => kind.startsWith("uses:"))).toEqual([]);
    // uses:statement + statement+explicit + statement+proof + statement+proof+explicit, before the rename.
    expect(counts.get("is about")).toBe(3516 + 3255 + 12743 + 13698);
    // uses:proof + proof+explicit.
    expect(counts.get("proves with")).toBe(7697 + 13722);
    // Every variant with +explicit.
    expect(explicit).toBe(3255 + 13698 + 13722);
    expect(graph.linkCount).toBe(66_005);
  }, 60_000);

  it("finds the same 100 most-used declarations as the file's uses lines say, before any naming", () => {
    const graph = compactGraphFromProofMap(fileChunks(tenK!));
    const top = mostUsedDeclarations(graph, 100).map((node) => nodeId(graph, node));
    // The ten the old `uses:` prefix found, read before the rename.
    expect(top.slice(0, 10)).toEqual([
      "Set",
      "Preorder.toLE",
      "PartialOrder.toPreorder",
      "Set.instMembership",
      "DFunLike.coe",
      "Equiv",
      "Lattice.toSemilatticeInf",
      "EquivLike.toFunLike",
      "SemilatticeInf.toPartialOrder",
      "Equiv.instEquivLike",
    ]);
    // All 100, from the raw lines: a declaration's uses count once per user (statement, proof and ex joined).
    const records = readFileSync(tenK!, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);
    const names = new Map(records.filter((record) => record.t === "decl").map((record) => [record.id, record.name]));
    // Only uses whose both ends are in the cut are links.
    const counted = new Map<string, number>();
    for (const record of records) {
      if (record.t !== "uses" || !names.has(record.id)) continue;
      for (const id of new Set([...(record.stmt ?? []), ...(record.proof ?? []), ...(record.ex ?? [])])) {
        const name = names.get(id);
        if (name !== undefined) counted.set(name, (counted.get(name) ?? 0) + 1);
      }
    }
    const expected = new Map(top.map((name) => [name, counted.get(name)]));
    expect(new Map(top.map((name) => [name, inNeighbours(graph, findNode(graph, name)).filter(({ kind }) => LEAN_USE_RELATIONS.includes(kind)).length]))).toEqual(expected);
    // And nothing outside the 100 is used more than the last of them.
    const last = counted.get(top[99]!)!;
    expect([...counted].filter(([name, count]) => count > last && !top.includes(name))).toEqual([]);
  }, 60_000);
});

// All of Mathlib (about 230 MB): opt in with LEAN_PROOFMAP_FULL=1, it takes a while.
const full = process.env.LEAN_PROOFMAP_FULL ? realFile("mathlib-proofmap.ndjson") : null;
describe.skipIf(!full)("the whole Mathlib proof map", () => {
  it("fits", () => {
    const started = performance.now();
    const graph = compactGraphFromProofMap(fileChunks(full!));
    report("mathlib-proofmap", full!, graph, performance.now() - started);
    expect(graph.nodeCount).toBeGreaterThan(300_000);
    expect(compactGraphBytes(graph)).toBeLessThan(200 * 1024 * 1024);
  }, 300_000);
});
