import { EMBED_RECIPE } from "@semantra/core";
import { describe, expect, it, vi } from "vitest";

import type { ImportedDataset } from "./datasetGraph";
import { importedSceneId, type ImportedDatasetId } from "./identity";
import { datasetMeaning, meaningRevision, scoreByMeaning, storesMeaning } from "./meaning";
import { rememberTermDocs } from "./termDocs";

// The model, as a stand-in: "war" points along the first axis, anything else along the second.
const stub = vi.hoisted(() => ({
  pipeline: vi.fn(),
  extract: vi.fn(async (text: string) => ({
    data: Float32Array.from(text.includes("war") ? [1, 0, 0] : [0, 1, 0]),
  })),
}));
vi.mock("@huggingface/transformers", () => ({
  env: {},
  pipeline: stub.pipeline.mockImplementation(async () => stub.extract),
}));

const MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const ID = "imported-mini-abc" as ImportedDatasetId;

const int8 = (values: number[]): string => {
  const bytes = Int8Array.from(values.map((value) => Math.round(value * 127)));
  return btoa(String.fromCharCode(...new Uint8Array(bytes.buffer)));
};

const dataset = (embedding: unknown): ImportedDataset =>
  ({ id: ID, files: [{ name: "mini.json", json: { corpus: { name: "Mini", embedding }, nodes: [], links: [] } }] }) as unknown as ImportedDataset;

const embedding = (model = MODEL) => ({
  model,
  dtype: "q8",
  dims: 3,
  encoding: "int8-base64",
  vectors: { "term:Krieg": int8([1, 0, 0]), "term:Hilfe": int8([0, 1, 0]), "text:A": int8([0.6, 0.8, 0]) },
});

describe("what an imported Dataset knows of meaning", () => {
  it("is the vectors its Corpus file carries, by scene id, for a model this build loads", () => {
    const meaning = datasetMeaning(dataset(embedding()))!;
    expect(storesMeaning(dataset(embedding()))).toBe(true);
    expect([...meaning.vectors.keys()]).toEqual(["term:Krieg", "term:Hilfe", "text:A"].map((id) => importedSceneId(ID, id)));
    const [x, y] = meaning.vectors.get(importedSceneId(ID, "text:A"))!;
    expect(Math.hypot(x!, y!)).toBeCloseTo(1, 5);
  });

  it("is nothing for a file without vectors, or with a model this build does not load", () => {
    expect(storesMeaning(dataset(undefined))).toBe(false);
    expect(storesMeaning(dataset(embedding("someone/else")))).toBe(false);
    expect(datasetMeaning(dataset(embedding("someone/else")))).toBeNull();
  });

  it("reads a vault bundle's top-level embedding as well as a Corpus file's corpus.embedding", () => {
    // `storesMeaning` and `datasetMeaning` read only `dataset.files`, so this partial Dataset hides nothing.
    const bundle = (json: unknown): ImportedDataset =>
      ({ id: ID, files: [{ name: "vault.json", json }] }) as unknown as ImportedDataset;
    const vault = { vault: { name: "V" }, nodes: [], links: [], embedding: embedding() };
    expect(storesMeaning(bundle(vault))).toBe(true);
    expect([...datasetMeaning(bundle(vault))!.vectors.keys()]).toEqual(
      ["term:Krieg", "term:Hilfe", "text:A"].map((id) => importedSceneId(ID, id)),
    );
    expect(storesMeaning(bundle({ corpus: { name: "C", embedding: embedding() } }))).toBe(true);
    // The model pin holds at the top level too: a file is not trusted to name what the browser loads.
    expect(storesMeaning(bundle({ ...vault, embedding: embedding("some/other-model") }))).toBe(false);
    expect(storesMeaning(bundle({ vault: { name: "V" }, nodes: [], links: [] }))).toBe(false);
  });

  it("scores the nodes asked about against the search, best first, and skips nodes with no vector", async () => {
    const meaning = datasetMeaning(dataset(embedding()))!;
    const scene = (id: string) => importedSceneId(ID, id);
    const all = await scoreByMeaning(meaning, "war", { limit: 10 });
    expect(all.map((match) => match.nodeId)).toEqual([scene("term:Krieg"), scene("text:A"), scene("term:Hilfe")]);
    const some = await scoreByMeaning(meaning, "aid", { limit: 1, nodeIds: [scene("text:A"), scene("term:Hilfe"), "elsewhere:1"] });
    expect(some.map((match) => match.nodeId)).toEqual([scene("term:Hilfe")]);
  });

  it("scores by how far above the Dataset's mean similarity a node is, so bunched cosines spread out", async () => {
    // Cosines 1, 0.6 and 0 for "war": mean 0.53, deviation 0.41. Krieg is 1.13 deviations up,
    // A 0.16, Hilfe below the mean; 1.5 deviations up scores the default threshold, 0.35.
    const meaning = datasetMeaning(dataset(embedding()))!;
    const scores = Object.fromEntries(
      (await scoreByMeaning(meaning, "war", { limit: 10 })).map(({ nodeId, score }) => [nodeId.split(":").slice(1).join(":"), score]),
    );
    expect(scores["term:Krieg"]).toBeCloseTo((1.13 * 0.35) / 1.5, 2);
    expect(scores["text:A"]).toBeCloseTo((0.16 * 0.35) / 1.5, 2);
    expect(scores["term:Hilfe"]).toBe(0);
  });

  it("embeds a search once, however often the Scene runs it again", async () => {
    const meaning = datasetMeaning(dataset(embedding()))!;
    stub.extract.mockClear();
    await scoreByMeaning(meaning, "cold war again", { limit: 10 });
    await scoreByMeaning(meaning, " cold war again ", { limit: 10 });
    expect(stub.extract).toHaveBeenCalledTimes(1);
  });

  it("starts loading the model when a Dataset that stores meaning arrives, and not for one that stores none", async () => {
    // A fresh module: the tests above loaded the model already.
    vi.resetModules();
    const { prewarmMeaning: prewarm } = await import("./meaning");
    stub.pipeline.mockClear();
    prewarm(dataset(undefined));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stub.pipeline).not.toHaveBeenCalled();
    prewarm(dataset(embedding()));
    // At the commit the vector index's recipe pins, the one the vault pass embeds at, so the Worker loads one pipeline.
    await vi.waitFor(() =>
      expect(stub.pipeline).toHaveBeenCalledWith("feature-extraction", MODEL, {
        dtype: "q8",
        revision: EMBED_RECIPE.revision,
        progress_callback: expect.any(Function),
      }),
    );
  });
});

/** A vault's embedding with each note's text digest: the same vectors as `embedding()`, so cosine alone puts Hilfe first for "zebra". */
const withDigests = (tag: string, digests?: Record<string, string>) => ({
  ...embedding(),
  digests: digests ?? { "term:Krieg": `${tag}-krieg`, "term:Hilfe": `${tag}-hilfe`, "text:A": `${tag}-a` },
});

describe("a search ranked with the words of the notes (059)", () => {
  const scene = (id: string) => importedSceneId(ID, id);
  const remember = (tag: string) =>
    rememberTermDocs([
      { digest: `${tag}-krieg`, text: "The war ended." },
      { digest: `${tag}-hilfe`, text: "Aid for the villages." },
      { digest: `${tag}-a`, text: "A note about the zebra herd and its zebra foals." },
    ]);

  it("ranks the note holding the query's words first when the embedding has digests and the docs are remembered", async () => {
    remember("fused");
    const meaning = datasetMeaning(dataset(withDigests("fused")))!;
    expect(meaning.terms).not.toBeNull();
    // "zebra" embeds along the second axis: by cosine alone Hilfe (1) leads text:A (0.8).
    const ranked = await scoreByMeaning(meaning, "zebra", { limit: 10 });
    expect(ranked[0]!.nodeId).toBe(scene("text:A"));
  });

  it("keeps today's order when no doc was remembered, or the embedding has no digests", async () => {
    const forgotten = datasetMeaning(dataset(withDigests("forgotten")))!;
    expect(forgotten.terms).toBeNull();
    expect((await scoreByMeaning(forgotten, "zebra", { limit: 10 }))[0]!.nodeId).toBe(scene("term:Hilfe"));
    remember("nodigests");
    const corpus = datasetMeaning(dataset(embedding()))!;
    expect(corpus.terms).toBeNull();
    expect((await scoreByMeaning(corpus, "zebra", { limit: 10 }))[0]!.nodeId).toBe(scene("term:Hilfe"));
  });

  it("is all or nothing: one digest with no remembered doc leaves the whole Dataset on the cosine", () => {
    remember("partial");
    const digests = { "term:Krieg": "partial-krieg", "term:Hilfe": "partial-hilfe", "text:A": "partial-never-read" };
    expect(datasetMeaning(dataset(withDigests("partial", digests)))!.terms).toBeNull();
  });

  it("changes the revision when only a digest changes", () => {
    const base = meaningRevision(dataset(withDigests("rev")));
    expect(meaningRevision(dataset(withDigests("rev")))).toBe(base);
    expect(meaningRevision(dataset(withDigests("rev", { "term:Krieg": "rev-krieg", "term:Hilfe": "rev-hilfe", "text:A": "rev-edited" })))).not.toBe(base);
    // A Corpus file has no digests, and that is not a digest of "".
    expect(meaningRevision(dataset(embedding()))).not.toBe(0);
  });
});

describe("the revision of a Dataset's meaning", () => {
  it("is 0 without vectors", () => {
    expect(meaningRevision(dataset(undefined))).toBe(0);
    expect(meaningRevision(dataset(embedding("someone/else")))).toBe(0);
  });

  it("is the same for the same vectors read again as a new object, in any order, and for another Dataset object", () => {
    const first = meaningRevision(dataset(embedding()));
    expect(first).not.toBe(0);
    // What a vault re-read does: the embedding is rebuilt (a deep copy, here with the notes in another order).
    const rebuilt = embedding();
    rebuilt.vectors = Object.fromEntries(Object.entries(rebuilt.vectors).reverse()) as typeof rebuilt.vectors;
    expect(meaningRevision(dataset(rebuilt))).toBe(first);
    expect(meaningRevision(dataset(structuredClone(embedding())))).toBe(first);
  });

  it("changes when a note's vector, a note, or the dimensions change", () => {
    const base = meaningRevision(dataset(embedding()));
    const edited = embedding();
    edited.vectors["text:A"] = int8([0.1, 0.9, 0]);
    expect(meaningRevision(dataset(edited))).not.toBe(base);
    const fewer = embedding();
    delete (fewer.vectors as Record<string, string>)["term:Hilfe"];
    expect(meaningRevision(dataset(fewer))).not.toBe(base);
    expect(meaningRevision(dataset({ ...embedding(), dims: 4 }))).not.toBe(base);
  });

  it("never throws on a malformed file: a vector that is not a string is a marker of its own", () => {
    const malformed = embedding();
    (malformed.vectors as Record<string, unknown>)["text:A"] = 42;
    (malformed.vectors as Record<string, unknown>)["term:Hilfe"] = null;
    expect(() => meaningRevision(dataset(malformed))).not.toThrow();
    const revision = meaningRevision(dataset(malformed));
    expect(revision).not.toBe(0);
    expect(revision).not.toBe(meaningRevision(dataset(embedding())));
    // The same malformed file is the same revision.
    const again = embedding();
    (again.vectors as Record<string, unknown>)["text:A"] = 42;
    (again.vectors as Record<string, unknown>)["term:Hilfe"] = null;
    expect(meaningRevision(dataset(again))).toBe(revision);
  });
});

