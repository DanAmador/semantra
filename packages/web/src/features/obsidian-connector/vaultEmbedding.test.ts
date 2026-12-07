import { readFileSync } from "node:fs";

import type { VaultBundle, VaultFile } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const defaultRun = async (task: string, input: { text?: string }) => {
  if (task === "load") return true;
  // A note the model chokes on, to see one bad note cost only itself.
  if (input.text?.includes("POISON")) throw new Error("tokenizer exploded");
  const vector = new Float32Array(4);
  // A deterministic fake: the vector leans on the text's length.
  vector[0] = 1;
  vector[1] = (input.text?.length ?? 0) / 100;
  return vector;
};
const run = vi.fn(defaultRun);

// The module `vaultEmbedding` imports lazily: vitest mocks a dynamic import as it does a static one.
vi.mock("@/entities/query/lib/importedConnector/embedRunner", () => ({ embedRunner: { run } }));

const { embeddableNotes, embedVault, vectorsByKey } = await import("./vaultEmbedding");

/** The embed pass over a bundle's files, as `vaultSync` composes it. */
const embedFiles = (bundle: VaultBundle, files: readonly VaultFile[], options?: Parameters<typeof embedVault>[1]) =>
  embedVault(embeddableNotes(bundle, files), options);

const BUNDLE = {
  vault: { name: "V", format: "vault" as const, notes: 2 },
  nodes: [
    { path: "a.md", label: "A", kind: "note", group: "" },
    { path: "b.md", label: "B", kind: "note", group: "" },
    { path: "folder", label: "folder", kind: "folder", group: "folder" },
  ],
  links: [],
};

const FILES = [
  { path: "a.md", text: "# A\n\nAlpha body.", modified: 1, size: 14 },
  { path: "b.md", text: "# B\n\nBeta body.", modified: 2, size: 13 },
];

/** The texts the embedder was asked for, in order. */
const embedded = (): string[] =>
  run.mock.calls.filter(([task]) => task === "embed").map(([, input]) => (input as { text: string }).text);

beforeEach(() => {
  // Braces: vitest would run a returned mock as the hook's teardown.
  run.mockClear();
});

describe("embedVault", () => {
  it("embeds the notes, not the folders, and names the pinned model", async () => {
    const embedding = await embedFiles(BUNDLE, FILES);
    expect(embedding).not.toBeNull();
    expect(embedding!.model).toBe("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
    expect(embedding!.dtype).toBe("q8");
    expect(embedding!.dims).toBe(4);
    expect(Object.keys(embedding!.vectors).sort()).toEqual(["a.md", "b.md"]);
    expect(embedding!.encoding).toBe("int8-base64");
  });

  it("carries each embedded note's text digest, by path, and no prose", async () => {
    const embedding = await embedFiles(BUNDLE, FILES);
    const notes = embeddableNotes(BUNDLE, FILES);
    expect(embedding!.digests).toEqual(Object.fromEntries(notes.map((note) => [note.path, note.digest])));
    expect(JSON.stringify(embedding!.digests)).not.toContain("Alpha");
  });

  it("reports progress as it goes", async () => {
    const onProgress = vi.fn();
    await embedFiles(BUNDLE, FILES, { onProgress });
    expect(onProgress).toHaveBeenCalledWith(2, 2);
  });

  it("returns null when the model cannot be loaded, so structure still imports", async () => {
    run.mockRejectedValueOnce(new Error("no network"));
    expect(await embedFiles(BUNDLE, FILES)).toBeNull();
  });

  it("rethrows an abort instead of calling it a load failure", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(embedFiles(BUNDLE, FILES, { signal: controller.signal })).rejects.toThrow();
  });

  it("embeds the parsed note: same title and prose, different header and code, same passage text", async () => {
    const files = [
      {
        path: "x.md",
        text: "# Same title\nStatus: Open\nType: ticket\nGitHub: #12\n\nShared prose.\n\n```ts\nconst codeOnlyInX = 1;\n```\n",
        modified: 1,
        size: 1,
      },
      {
        path: "y.md",
        text: "---\nstatus: Closed\n---\n# Same title\n\nShared prose.\n\n```py\nprint('codeOnlyInY')\n```\n",
        modified: 1,
        size: 1,
      },
    ];
    const bundle = {
      ...BUNDLE,
      nodes: files.map((file) => ({ path: file.path, label: "Same title", kind: "note", group: "" })),
    };
    await embedFiles(bundle, files);
    const texts = embedded();
    expect(texts).toHaveLength(2);
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toBe("Same title\n\nShared prose.");
    for (const text of texts) {
      expect(text).not.toMatch(/Status|Type:|GitHub|codeOnly|```/);
    }
  });

  it("gives a note with a title and no body a vector", async () => {
    const files = [{ path: "empty.md", text: "# Only a title\n", modified: 1, size: 1 }];
    const bundle = { ...BUNDLE, nodes: [{ path: "empty.md", label: "Only a title", kind: "note", group: "" }] };
    const embedding = await embedFiles(bundle, files);
    expect(Object.keys(embedding!.vectors)).toEqual(["empty.md"]);
    expect(embedded()).toEqual(["Only a title"]);
  });

  it("skips only the note that will not embed, and keeps the others' meaning", async () => {
    const files = [...FILES, { path: "c.md", text: "# C\n\nPOISON note.", modified: 3, size: 17 }];
    const bundle = { ...BUNDLE, nodes: [...BUNDLE.nodes, { path: "c.md", label: "C", kind: "note", group: "" }] };
    const onProgress = vi.fn();
    const embedding = await embedFiles(bundle, files, { onProgress });
    expect(Object.keys(embedding!.vectors).sort()).toEqual(["a.md", "b.md"]);
    // The bad note still counts as done, so the pane's progress reaches its end.
    expect(onProgress).toHaveBeenLastCalledWith(3, 3);
  });

  // F11: a Worker that stopped mid-pass is no fault of the notes after it.
  it("stops the pass when the embedding worker stops, and says so, instead of trying every note after it", async () => {
    const { WorkerStoppedError } = await import("@/shared/lib/offThread");
    run.mockImplementation(async (task: string, input: { text?: string }) => {
      if (task === "embed" && input.text?.includes("Beta")) throw new WorkerStoppedError();
      return defaultRun(task, input);
    });
    const files = [...FILES, { path: "c.md", text: "# C\n\nGamma body.", modified: 3, size: 14 }];
    const bundle = { ...BUNDLE, nodes: [...BUNDLE.nodes, { path: "c.md", label: "C", kind: "note", group: "" }] };
    try {
      const stopped = vi.fn();
      const result = await embedFiles(bundle, files, { onWorkerStopped: stopped });
      expect(stopped).toHaveBeenCalledOnce();
      expect(Object.keys(result?.vectors ?? {})).toEqual(["a.md"]);
      expect(embedded().some((text) => text.includes("Gamma"))).toBe(false);
    } finally {
      run.mockImplementation(defaultRun);
    }
  });

  it("returns null when no note will embed at all", async () => {
    const files = [{ path: "c.md", text: "# C\n\nPOISON note.", modified: 3, size: 17 }];
    const bundle = { ...BUNDLE, nodes: [{ path: "c.md", label: "C", kind: "note", group: "" }] };
    expect(await embedFiles(bundle, files)).toBeNull();
  });

  it("rethrows an abort that lands in the middle of a note", async () => {
    const controller = new AbortController();
    run.mockImplementationOnce(async () => true);
    run.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error("aborted");
    });
    await expect(embedFiles(BUNDLE, FILES, { signal: controller.signal })).rejects.toThrow();
  });
});

describe("embedVault with a cache", () => {
  const loads = () => run.mock.calls.filter(([task]) => task === "load");
  const cachedVectors = async () => {
    const first = await embedFiles(BUNDLE, FILES);
    run.mockClear();
    return { first: first!, cache: new Map(Object.entries(vectorsByKey(first!, embeddableNotes(BUNDLE, FILES)))) };
  };

  it("never loads the model when every note is a cache hit", async () => {
    const { first, cache } = await cachedVectors();
    const second = await embedFiles(BUNDLE, FILES, { cached: cache });
    expect(loads()).toHaveLength(0);
    expect(embedded()).toEqual([]);
    expect(second!.vectors).toEqual(first.vectors);
  });

  it("keeps every cached vector when the model could not load anyway, proving it is never tried", async () => {
    const { first, cache } = await cachedVectors();
    run.mockRejectedValue(new Error("offline"));
    try {
      const second = await embedFiles(BUNDLE, FILES, { cached: cache });
      expect(second!.vectors).toEqual(first.vectors);
      expect(run).not.toHaveBeenCalled();
    } finally {
      run.mockReset();
      run.mockImplementation(defaultRun);
    }
  });

  it("keeps the cached vectors and drops only the changed note when the load fails", async () => {
    const { first, cache } = await cachedVectors();
    run.mockRejectedValueOnce(new Error("offline"));
    const edited = [FILES[0]!, { ...FILES[1]!, text: "# B\n\nBeta, edited." }];
    const onProgress = vi.fn();
    const second = await embedFiles(BUNDLE, edited, { cached: cache, onProgress });
    expect(second).not.toBeNull();
    expect(second!.vectors).toEqual({ "a.md": first.vectors["a.md"] });
    expect(embedded()).toEqual([]);
    expect(onProgress).toHaveBeenLastCalledWith(2, 2);
  });

  it("loads once, then embeds the uncached notes, when only some are cached", async () => {
    const { cache } = await cachedVectors();
    const edited = [{ ...FILES[0]!, text: "# A\n\nAlpha, edited." }, FILES[1]!];
    await embedFiles(BUNDLE, edited, { cached: cache });
    expect(loads()).toHaveLength(1);
    expect(embedded()).toEqual(["A\n\nAlpha, edited."]);
  });

  it("still hits the cache for a note only touched or renamed, since the key is its content", async () => {
    const { first, cache } = await cachedVectors();
    const touched = [{ ...FILES[0]!, modified: 99, size: 999 }, FILES[1]!];
    const second = await embedFiles(BUNDLE, touched, { cached: cache });
    expect(loads()).toHaveLength(0);
    expect(second!.vectors).toEqual(first.vectors);
  });

  it("gives null when nothing is cached and the load fails", async () => {
    run.mockRejectedValueOnce(new Error("offline"));
    expect(await embedFiles(BUNDLE, FILES, { cached: new Map() })).toBeNull();
    expect(embedded()).toEqual([]);
  });

  it("rethrows an abort that lands during the load instead of calling it a load failure", async () => {
    const controller = new AbortController();
    run.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error("aborted");
    });
    await expect(embedFiles(BUNDLE, FILES, { signal: controller.signal })).rejects.toThrow();
  });
});

describe("embeddableNotes", () => {
  it("leaves a Canvas file out: it is a node of the bundle, but its text is JSON", () => {
    const bundle = { ...BUNDLE, nodes: [...BUNDLE.nodes, { path: "board.canvas", label: "board", kind: "canvas", group: "" }] };
    const files = [...FILES, { path: "board.canvas", text: '{"nodes":[],"edges":[]}', modified: 3, size: 22 }];
    expect(embeddableNotes(bundle, files).map((note) => note.path)).toEqual(["a.md", "b.md"]);
  });
});

describe("vectorsByKey", () => {
  it("re-keys each vector from its path to its note's content key, so the next sync embeds only what changed", async () => {
    const notes = embeddableNotes(BUNDLE, FILES);
    const first = await embedVault(notes);
    const kept = vectorsByKey(first!, notes);
    expect(Object.keys(kept).sort()).toEqual(notes.map((note) => note.key).sort());
    expect(kept[notes[0]!.key]).toBe(first!.vectors["a.md"]);

    run.mockClear();
    const second = await embedFiles(BUNDLE, FILES, { cached: new Map(Object.entries(kept)) });
    expect(embedded()).toEqual([]);
    expect(second!.vectors).toEqual(first!.vectors);
    expect(second!.dims).toBe(4);

    // One note's text is edited: only its passages are embedded again.
    run.mockClear();
    const edited = [FILES[0]!, { ...FILES[1]!, text: "# B\n\nBeta, edited." }];
    await embedFiles(BUNDLE, edited, { cached: new Map(Object.entries(kept)) });
    expect(embedded()).toEqual(["B\n\nBeta, edited."]);
  });

  it("leaves out a note that has no vector", () => {
    const notes = embeddableNotes(BUNDLE, FILES);
    const embedding = { model: "m", dtype: "q8", dims: 4, encoding: "int8-base64" as const, vectors: { "a.md": "AAAA" } };
    expect(vectorsByKey(embedding, notes)).toEqual({ [notes[0]!.key]: "AAAA" });
  });
});

describe("embeddableNotes", () => {
  const keyOf = (path: string, text: string, modified = 1) =>
    embeddableNotes({ ...BUNDLE, nodes: [{ path, label: "x", kind: "note", group: "" }] }, [
      { path, text, modified, size: text.length },
    ])[0]!.key;

  it("keys a note by the pinned model, its dtype and a 64-bit hash of the exact text embedded", () => {
    const [note] = embeddableNotes(BUNDLE, FILES);
    expect(note).toMatchObject({ path: "a.md", text: "A\n\nAlpha body." });
    expect(note!.key).toMatch(/^Xenova\/paraphrase-multilingual-MiniLM-L12-v2\|q8\|[0-9a-f]{16}$/);
  });

  it("hashes with FNV-1a 64, so a key is stable across releases", () => {
    // FNV-1a 64 of "A\n\nAlpha body.", worked out independently with BigInt arithmetic.
    expect(embeddableNotes(BUNDLE, FILES)[0]!.key.split("|")[2]).toBe(fnvReference("A\n\nAlpha body."));
  });

  it("gives the same key to the same text whatever the path or the modified time", () => {
    expect(keyOf("a.md", "# A\n\nSame.")).toBe(keyOf("moved/renamed.md", "# A\n\nSame.", 99));
  });

  it("gives a different key when the text embedded changes, and the same when only the header does", () => {
    expect(keyOf("a.md", "# A\n\nOne.")).not.toBe(keyOf("a.md", "# A\n\nTwo."));
    // The `Status:` line is not embedded, so changing it keeps the vector.
    expect(keyOf("a.md", "# A\nStatus: open\n\nBody.")).toBe(keyOf("a.md", "# A\nStatus: closed\n\nBody."));
  });

  it("chooses notes by the files passed, not by kind: a note whose Type says folder is still a note", () => {
    const bundle = {
      ...BUNDLE,
      nodes: [
        { path: "a.md", label: "A", kind: "folder", group: "" },
        { path: "b.md", label: "B", kind: "tag", group: "" },
        { path: "folder", label: "folder", kind: "folder", group: "folder" },
      ],
    };
    const extra = { path: "not-in-bundle.md", text: "# X\n", modified: 1, size: 4 };
    expect(embeddableNotes(bundle, [...FILES, extra]).map((note) => note.path)).toEqual(["a.md", "b.md"]);
  });
});

describe("embedVault for the shared vector index (ticket 031)", () => {
  it("hands each embedded note's vectors out by its digest, with one vector per passage, and none for a cached note", async () => {
    const notes = embeddableNotes(BUNDLE, FILES);
    const onVectors = vi.fn();
    const embedding = await embedVault(notes, { cached: new Map([[notes[0]!.key, "AAAA"]]), onVectors });
    expect(onVectors).toHaveBeenCalledTimes(1);
    const batch = onVectors.mock.calls[0]![0] as { digest: string; vector: string; passages: string[] }[];
    expect(batch).toHaveLength(1);
    expect(batch[0]!.digest).toBe(notes[1]!.digest);
    expect(batch[0]!.vector).toBe(embedding!.vectors["b.md"]);
    expect(batch[0]!.passages).toHaveLength(1);
    // Passage vectors reach the index only through onVectors: the returned embedding is the Dataset's and carries note vectors and their text digests, never passages.
    expect(Object.keys(embedding!)).toEqual(["model", "dtype", "dims", "encoding", "vectors", "digests"]);
  });

  it("says each embedded passage, so a host can beat its marker from the work", async () => {
    const long = { path: "long.md", text: `# Long\n\n${"word ".repeat(450)}`, modified: 1, size: 2300 };
    const bundle = { ...BUNDLE, nodes: [{ path: "long.md", label: "Long", kind: "note", group: "" }] };
    const onPassage = vi.fn();
    const onVectors = vi.fn();
    await embedFiles(bundle, [long], { onPassage, onVectors });
    const passages = (onVectors.mock.calls[0]![0] as { passages: string[] }[])[0]!.passages.length;
    expect(passages).toBeGreaterThan(1);
    expect(onPassage).toHaveBeenCalledTimes(passages);
  });

  it("embeds a text two notes share once, and still gives both a vector", async () => {
    const twin = [
      { path: "a.md", text: "# Twin\n\nSame prose.", modified: 1, size: 20 },
      { path: "b.md", text: "# Twin\n\nSame prose.", modified: 1, size: 20 },
    ];
    const onVectors = vi.fn();
    const embedding = await embedFiles(BUNDLE, twin, { onVectors });
    expect(embedded()).toHaveLength(1);
    expect(onVectors).toHaveBeenCalledTimes(1);
    expect(embedding!.vectors["a.md"]).toBe(embedding!.vectors["b.md"]);
  });
});

describe("loading the embed runner", () => {
  it("imports embedRunner only lazily, so the model's library stays off the Scene's boot path", () => {
    const staticImports = (path: string) => {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      return { source, imports: [...source.matchAll(/^import[^;]*?from\s+"([^"]+)";?$/gms)].map((match) => match[1]!) };
    };
    const vault = staticImports("./vaultEmbedding.ts");
    expect(vault.imports.some((specifier) => /\/embedRunner$|transformers/.test(specifier))).toBe(false);
    expect(vault.imports).toContain("@/entities/query/lib/importedConnector/loadEmbedRunner");
    // The loader it goes through imports the tab's runner only when it runs (ticket 022).
    const loader = staticImports("../../entities/query/lib/importedConnector/loadEmbedRunner.ts");
    expect(loader.imports.some((specifier) => /\/embedRunner$|transformers/.test(specifier))).toBe(false);
    expect(loader.source).toContain('import("./embedRunner")');
  });
});

/** FNV-1a 64 over UTF-8, the slow and obvious way, to check the limb arithmetic against. */
const fnvReference = (text: string): string => {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
};
