// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOST_EMBED_FILES, isAssetUnavailable, isSimilarDeclined } from "../../web/src/entities/query/lib/importedConnector/hostEmbed";
import { createSimilarFiles, sha256Hex, SIMILAR_WORDS, type SimilarMode, type SimilarPins, type SimilarStore } from "../src/host/similarFiles";

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const SCRIPT = "the worker";
const WASM = "the runtime, larger";

const pinsFor = async (script = SCRIPT, wasm = WASM): Promise<SimilarPins> => ({
  [HOST_EMBED_FILES.script]: { url: "https://site.example/similar/worker.js", sha256: await sha256Hex(bytesOf(script)), bytes: bytesOf(script).byteLength },
  [HOST_EMBED_FILES.wasm]: { url: "https://cdn.example/ort.wasm", sha256: await sha256Hex(bytesOf(wasm)), bytes: bytesOf(wasm).byteLength },
});

const memoryStore = (initial: Record<string, ArrayBuffer> = {}): SimilarStore & { kept: Map<string, ArrayBuffer> } => {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    has: async (url) => kept.has(url),
    get: async (url) => kept.get(url) ?? null,
    put: async (url, bytes) => void kept.set(url, bytes),
    remove: async (url) => void kept.delete(url),
    prune: async (urls) => {
      for (const url of [...kept.keys()]) if (!urls.includes(url)) kept.delete(url);
    },
  };
};

/** A response that streams `body` in chunks of `chunk` bytes. */
const streamed = (body: ArrayBuffer, chunk = 4) => {
  const all = new Uint8Array(body);
  let at = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (at >= all.length) return { done: true as const, value: undefined };
          const value = all.slice(at, at + chunk);
          at += value.length;
          return { done: false as const, value };
        },
        cancel: vi.fn(async () => undefined),
      }),
    },
    arrayBuffer: async () => body,
  } as never;
};

const setup = async (
  options: { mode?: SimilarMode; stored?: Record<string, ArrayBuffer>; answer?: boolean; served?: Record<string, ArrayBuffer | Error | number>; bundled?: Record<string, string> } = {},
) => {
  const all = await pinsFor();
  // A bundled file is not pinned for download (ticket 294): the public edition pins the WASM only.
  const pins = options.bundled ? Object.fromEntries(Object.entries(all).filter(([name]) => !Object.hasOwn(options.bundled!, name))) : all;
  const store = memoryStore(options.stored);
  let mode: SimilarMode = options.mode ?? "ask";
  const served: Record<string, ArrayBuffer | Error | number> = options.served ?? {
    [all[HOST_EMBED_FILES.script]!.url]: bytesOf(SCRIPT),
    [all[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM),
  };
  const fetched: string[] = [];
  const ask = vi.fn(async (_about: { megabytes: number }) => options.answer ?? true);
  const set = vi.fn((next: SimilarMode) => {
    mode = next;
  });
  const files = createSimilarFiles({
    pins,
    ...(options.bundled ? { bundled: options.bundled } : {}),
    store,
    fetch: async (url) => {
      fetched.push(url);
      const reply = served[url];
      if (reply instanceof Error) throw reply;
      if (typeof reply === "number") return { ok: false, status: reply, body: null, arrayBuffer: async () => new ArrayBuffer(0) } as never;
      if (!reply) throw new TypeError("Failed to fetch");
      return streamed(reply);
    },
    sha256: sha256Hex,
    mode: { get: () => mode, set },
    ask,
  });
  return { files, pins, store, ask, fetched, set, mode: () => mode };
};

describe("Similar's files in the public edition (ticket 037)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("asks once, on the first use, then fetches both files, checks them and keeps them", async () => {
    const { files, ask, fetched, store, pins, mode } = await setup();
    const worker = await files.readAsset(HOST_EMBED_FILES.script);
    expect(new TextDecoder().decode(worker)).toBe(SCRIPT);
    expect(ask).toHaveBeenCalledOnce();
    expect(fetched).toEqual([pins[HOST_EMBED_FILES.script]!.url, pins[HOST_EMBED_FILES.wasm]!.url]);
    expect([...store.kept.keys()].sort()).toEqual([pins[HOST_EMBED_FILES.script]!.url, pins[HOST_EMBED_FILES.wasm]!.url].sort());
    expect(mode()).toBe("on");

    // The next use reads what is kept: no question, no network.
    await files.readAsset(HOST_EMBED_FILES.wasm);
    expect(ask).toHaveBeenCalledOnce();
    expect(fetched).toHaveLength(2);
  });

  it("tells the question how much it is about (the runtime's size)", async () => {
    const { files, ask } = await setup();
    await files.readAsset(HOST_EMBED_FILES.script);
    expect(ask).toHaveBeenCalledWith({ megabytes: 1 });
  });

  it("shares one question and one download between the Worker's two reads", async () => {
    const { files, ask, fetched } = await setup();
    const [script, wasm] = await Promise.all([files.readAsset(HOST_EMBED_FILES.script), files.readAsset(HOST_EMBED_FILES.wasm)]);
    expect(new TextDecoder().decode(script)).toBe(SCRIPT);
    expect(new TextDecoder().decode(wasm)).toBe(WASM);
    expect(ask).toHaveBeenCalledOnce();
    expect(fetched).toHaveLength(2);
  });

  it("says how far it is: bytes loaded of the bytes in all the files, to every reader", async () => {
    const { files } = await setup();
    const first = vi.fn();
    const second = vi.fn();
    await Promise.all([files.readAsset(HOST_EMBED_FILES.script, first), files.readAsset(HOST_EMBED_FILES.wasm, second)]);
    const total = bytesOf(SCRIPT).byteLength + bytesOf(WASM).byteLength;
    for (const heard of [first, second]) {
      expect(heard).toHaveBeenLastCalledWith(total, total);
      const loaded = heard.mock.calls.map(([n]) => n as number);
      expect(loaded).toEqual([...loaded].sort((a, b) => a - b));
      expect(heard.mock.calls.every(([, t]) => t === total)).toBe(true);
    }
  });

  describe("a no", () => {
    it("is remembered, downloads nothing, and rejects as the person's answer", async () => {
      const { files, fetched, set, mode, store } = await setup({ answer: false });
      const refused = await files.readAsset(HOST_EMBED_FILES.script).catch((error: unknown) => error);
      expect(isSimilarDeclined(refused)).toBe(true);
      expect(set).toHaveBeenCalledWith("off");
      expect(mode()).toBe("off");
      expect(fetched).toEqual([]);
      expect(store.kept.size).toBe(0);
    });

    it("is not asked again: every later read is the same answer, at once", async () => {
      const { files, ask } = await setup({ answer: false });
      await files.readAsset(HOST_EMBED_FILES.script).catch(() => undefined);
      await expect(files.readAsset(HOST_EMBED_FILES.wasm)).rejects.toSatisfy(isSimilarDeclined);
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toSatisfy(isSimilarDeclined);
      expect(ask).toHaveBeenCalledOnce();
    });

    it("also holds both reads that waited on the one question", async () => {
      const { files, ask } = await setup({ answer: false });
      const outcomes = await Promise.allSettled([files.readAsset(HOST_EMBED_FILES.script), files.readAsset(HOST_EMBED_FILES.wasm)]);
      expect(outcomes.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
      expect(ask).toHaveBeenCalledOnce();
    });

    it("keeps Similar off even where the files are kept (it was turned off)", async () => {
      const pins = await pinsFor();
      const stored = {
        [pins[HOST_EMBED_FILES.script]!.url]: bytesOf(SCRIPT),
        [pins[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM),
      };
      const { files, ask } = await setup({ mode: "off", stored });
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toSatisfy(isSimilarDeclined);
      expect(ask).not.toHaveBeenCalled();
    });
  });

  it("asks nothing when both files are kept already, and fetches nothing", async () => {
    const pins = await pinsFor();
    const stored = { [pins[HOST_EMBED_FILES.script]!.url]: bytesOf(SCRIPT), [pins[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM) };
    const { files, ask, fetched } = await setup({ mode: "ask", stored });
    await files.readAsset(HOST_EMBED_FILES.script);
    expect(ask).not.toHaveBeenCalled();
    expect(fetched).toEqual([]);
  });

  it("after a yes, fetches again without asking when a file is missing or the plugin pins a new one", async () => {
    const pins = await pinsFor();
    const { files, ask, fetched } = await setup({ mode: "on", stored: { [pins[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM) } });
    await files.readAsset(HOST_EMBED_FILES.script);
    expect(ask).not.toHaveBeenCalled();
    expect(fetched).toEqual([pins[HOST_EMBED_FILES.script]!.url]);
  });

  it("drops a kept file that is damaged or cut short, and fetches it again", async () => {
    const pins = await pinsFor();
    const url = pins[HOST_EMBED_FILES.script]!.url;
    const { files, store, fetched } = await setup({
      mode: "on",
      stored: { [url]: bytesOf("the wor"), [pins[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM) },
    });
    const worker = await files.readAsset(HOST_EMBED_FILES.script);
    expect(new TextDecoder().decode(worker)).toBe(SCRIPT);
    expect(fetched).toEqual([url]);
    expect(new TextDecoder().decode(store.kept.get(url))).toBe(SCRIPT);
  });

  describe("a download that goes wrong keeps nothing and says why, in words", () => {
    it("offline", async () => {
      const { files, store } = await setup({ mode: "on", served: {} });
      const error = await files.readAsset(HOST_EMBED_FILES.script).catch((reason: unknown) => reason);
      expect(isAssetUnavailable(error)).toBe(true);
      expect((error as Error).message).toBe(SIMILAR_WORDS.offline);
      expect(store.kept.size).toBe(0);
    });

    it("a server that answers with an error", async () => {
      const pins = await pinsFor();
      const { files } = await setup({ mode: "on", served: { [pins[HOST_EMBED_FILES.script]!.url]: 404 } });
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toThrow(SIMILAR_WORDS.status(404));
    });

    it("a file that is not the pinned one (right size, other bytes)", async () => {
      const pins = await pinsFor();
      const { files, store } = await setup({
        mode: "on",
        served: { [pins[HOST_EMBED_FILES.script]!.url]: bytesOf("THE WORKER"), [pins[HOST_EMBED_FILES.wasm]!.url]: bytesOf(WASM) },
      });
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toThrow(SIMILAR_WORDS.mismatch);
      expect(store.kept.size).toBe(0);
    });

    it("a file shorter than pinned", async () => {
      const pins = await pinsFor();
      const { files } = await setup({ mode: "on", served: { [pins[HOST_EMBED_FILES.script]!.url]: bytesOf("the") } });
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toThrow(SIMILAR_WORDS.mismatch);
    });

    it("a file larger than pinned is cut off before it is all read", async () => {
      const pins = await pinsFor();
      const { files, store } = await setup({ mode: "on", served: { [pins[HOST_EMBED_FILES.script]!.url]: bytesOf(`${SCRIPT} and a great deal more`) } });
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toThrow(SIMILAR_WORDS.tooBig);
      expect(store.kept.size).toBe(0);
    });

    it("keeps the yes, so the next use fetches again without asking", async () => {
      const { files, ask, mode } = await setup({ mode: "ask", served: {} });
      await files.readAsset(HOST_EMBED_FILES.script).catch(() => undefined);
      expect(mode()).toBe("on");
      await files.readAsset(HOST_EMBED_FILES.script).catch(() => undefined);
      expect(ask).toHaveBeenCalledOnce();
    });

    it("a store that cannot keep the file", async () => {
      const { files, store } = await setup({ mode: "on" });
      store.put = async () => {
        throw new Error("quota");
      };
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toThrow(SIMILAR_WORDS.notKept);
    });
  });

  it("reads only the names it pins, never a path", async () => {
    const { files, fetched } = await setup({ mode: "on" });
    for (const name of ["../../app.json", "sub/file.js", "", "__proto__", "toString"]) {
      await expect(files.readAsset(name)).rejects.toThrow("is not a file name");
    }
    expect(fetched).toEqual([]);
  });

  describe("settings", () => {
    it("turns on without a question, fetches now, and says how far it is", async () => {
      const { files, ask, store, mode } = await setup();
      const heard = vi.fn();
      await files.turnOn(heard);
      expect(ask).not.toHaveBeenCalled();
      expect(mode()).toBe("on");
      expect(store.kept.size).toBe(2);
      expect(heard).toHaveBeenCalled();
    });

    it("turns off and keeps the files; Similar then answers as a no", async () => {
      const { files, store } = await setup();
      await files.turnOn();
      files.turnOff();
      expect(store.kept.size).toBe(2);
      await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toSatisfy(isSimilarDeclined);
    });

    it("removes the files, and asks again next time (unless it is off)", async () => {
      const { files, store, mode } = await setup();
      await files.turnOn();
      await files.remove();
      expect(store.kept.size).toBe(0);
      expect(mode()).toBe("ask");

      files.turnOff();
      await files.remove();
      expect(mode()).toBe("off");
    });

    it("reports what is chosen and whether every file is kept", async () => {
      const { files } = await setup();
      expect(await files.status()).toEqual({ mode: "ask", kept: false, megabytes: 1 });
      await files.turnOn();
      expect(await files.status()).toEqual({ mode: "on", kept: true, megabytes: 1 });
    });

    it("forgets a kept file of an older pin once the new ones are in", async () => {
      const { files, store } = await setup({ mode: "on", stored: { "https://site.example/similar/old-worker.js": bytesOf("old") } });
      await files.readAsset(HOST_EMBED_FILES.script);
      expect(store.kept.has("https://site.example/similar/old-worker.js")).toBe(false);
    });
  });
});

describe("Similar's Worker bundled in main.js (ticket 294)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads the bundled Worker at once, with no question and no download, and asks only for the WASM", async () => {
    const { files, ask, fetched, pins } = await setup({ bundled: { [HOST_EMBED_FILES.script]: SCRIPT } });
    expect(new TextDecoder().decode(await files.readAsset(HOST_EMBED_FILES.script))).toBe(SCRIPT);
    expect(ask).not.toHaveBeenCalled();
    expect(fetched).toEqual([]);

    await files.readAsset(HOST_EMBED_FILES.wasm);
    expect(ask).toHaveBeenCalledWith({ megabytes: 1 });
    expect(fetched).toEqual([pins[HOST_EMBED_FILES.wasm]!.url]);
    expect((await files.status()).kept).toBe(true);
  });

  it("gives the bundled Worker to no one while Similar is off", async () => {
    const { files } = await setup({ mode: "off", bundled: { [HOST_EMBED_FILES.script]: SCRIPT } });
    await expect(files.readAsset(HOST_EMBED_FILES.script)).rejects.toSatisfy(isSimilarDeclined);
  });
});

describe("sha256Hex", () => {
  it("is SHA-256 in lower-case hex", async () => {
    expect(await sha256Hex(bytesOf("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
