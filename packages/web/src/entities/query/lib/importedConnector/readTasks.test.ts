import { compactGraphFromProofMap, findNode, inNeighbours, nodeId } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { ImportedFileError } from "./errors";
import { fetchProofMap, indexProofMapFile, indexProofMapStream, readNodeRecord, readTasks } from "./readTasks";

import { createTaskRunner } from "@/shared/lib/offThread";

/** A small proof map in the Lean export's format (tools/lean-proofmap/README.md). */
const PROOF_MAP = [
  { t: "meta", source: "mathlib4" },
  { t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null, source: "folders" },
  { t: "module", name: "Mathlib.Logic.Basic", folder: "folder:Mathlib", imports: [] },
  { t: "decl", id: 0, kind: "def", module: "Mathlib.Logic.Basic", name: "Not", doc: "¬ a: `a → False`.", url: "u0" },
  { t: "decl", id: 1, kind: "theorem", module: "Mathlib.Logic.Basic", name: "not_not", doc: null, url: "u1" },
  { t: "uses", id: 1, stmt: [0], proof: [0], ex: [0] },
]
  .map((record) => JSON.stringify(record))
  .join("\n");

describe("indexing a proof map File (#264)", () => {
  const file = new Blob([PROOF_MAP]);

  it("reads the File in slices smaller than one line into the same index", async () => {
    const whole = compactGraphFromProofMap([new TextEncoder().encode(PROOF_MAP)]);
    await expect(indexProofMapFile(file, 5)).resolves.toEqual(whole);
    // Through a runner, as the page asks the read Worker (here in this thread: there is no Worker).
    const runner = createTaskRunner(readTasks, () => null, (error) => new Error(error.message));
    const graph = await runner.run("indexProofMap", { file, chunkBytes: 11 });
    expect(graph).toEqual(whole);
    expect(inNeighbours(graph, findNode(graph, "Not")).map(({ node, kind }) => `${kind} ${nodeId(graph, node)}`)).toEqual([
      "is about not_not",
    ]);
  });

  it("reads a declaration's doc string back from the File on demand", async () => {
    const graph = await indexProofMapFile(file, 7);
    await expect(readNodeRecord(file, graph, findNode(graph, "Not"))).resolves.toMatchObject({
      doc: "¬ a: `a → False`.",
      url: "u0",
    });
  });

  it("says a line that is not JSON makes the File unreadable", async () => {
    await expect(indexProofMapFile(new Blob(['{"t":"meta"}\nnot json\n']))).rejects.toThrow(
      new ImportedFileError("This file can't be read as a proof map: Line 2 is not valid JSON."),
    );
  });
});

/** Bytes as a stream, `size` bytes at a time. */
const streamOf = (bytes: Uint8Array, size: number): ReadableStream<Uint8Array> => {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(at, (at += size)));
    },
  });
};

const gzipped = async (text: string): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

describe("indexing a proof map as it streams in (#272)", () => {
  const whole = compactGraphFromProofMap([new TextEncoder().encode(PROOF_MAP)]);

  it("unpacks gzip as it arrives, whatever the chunk size, into the same index, keeping the unpacked bytes", async () => {
    const packed = await gzipped(PROOF_MAP);
    for (const size of [1, 3, 64, packed.length]) {
      const { graph, blob } = await indexProofMapStream(streamOf(packed, size));
      expect(graph).toEqual(whole);
      await expect(blob.text()).resolves.toBe(PROOF_MAP);
      await expect(readNodeRecord(blob, graph, findNode(graph, "Not"))).resolves.toMatchObject({ doc: "¬ a: `a → False`." });
    }
  });

  it("reads bytes that are not gzip as they are (a server that unpacked them already)", async () => {
    const { graph, blob } = await indexProofMapStream(streamOf(new TextEncoder().encode(PROOF_MAP), 5));
    expect(graph).toEqual(whole);
    expect(blob.size).toBe(new TextEncoder().encode(PROOF_MAP).length);
  });

  it("says a gzip stream cut short can't be read", async () => {
    const packed = await gzipped(PROOF_MAP);
    await expect(indexProofMapStream(streamOf(packed.subarray(0, packed.length - 12), 16))).rejects.toBeInstanceOf(ImportedFileError);
  });

  it("fetches only the link it is given, and says what the server answered", async () => {
    const packed = await gzipped(PROOF_MAP);
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return url.endsWith("map.ndjson.gz") ? new Response(new Blob([packed as BlobPart])) : new Response(null, { status: 403 });
    }) as typeof fetch;
    await expect(fetchProofMap("https://example.test/map.ndjson.gz", fetcher)).resolves.toMatchObject({ graph: whole });
    await expect(fetchProofMap("https://example.test/other.ndjson.gz", fetcher)).rejects.toThrow(
      new ImportedFileError("The proof map could not be fetched from https://example.test/other.ndjson.gz: the server answered 403."),
    );
    expect(asked).toEqual(["https://example.test/map.ndjson.gz", "https://example.test/other.ndjson.gz"]);
  });
});
