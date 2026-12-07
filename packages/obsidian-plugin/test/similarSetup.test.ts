// packages/obsidian-plugin/test/similarSetup.test.ts
// Similar's opt-in flow as the public edition wires it (ticket 075): the real files, store and settings controls,
// over a fake Cache API, a fake network and a fake answer to the dialog (the dialog itself: similarPrompt.test.ts).
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOST_EMBED_FILES, isAssetUnavailable, isSimilarDeclined } from "../../web/src/entities/query/lib/importedConnector/hostEmbed";
import { SIMILAR_NOTICES, SIMILAR_PROMPT } from "../src/host/similarCopy";
import { SIMILAR_WORDS, sha256Hex, type SimilarPins } from "../src/host/similarFiles";
import { askToDownloadSimilar } from "../src/host/similarPrompt";
import { createPublicSimilar } from "../src/host/similarSetup";
import { MODEL_CACHE, MODEL_ID, SIMILAR_CACHE } from "../src/host/similarStore";

import { madeNotices, notices } from "./obsidianStub";

vi.mock("../src/host/similarPrompt", () => ({ askToDownloadSimilar: vi.fn() }));

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const SCRIPT = "the worker";
const WASM = "the runtime, larger";
const SCRIPT_URL = "https://site.example/similar/worker.js";
const WASM_URL = "https://cdn.example/ort.wasm";
const MODEL_URL = `https://huggingface.co/${MODEL_ID}/resolve/main/tokenizer.json`;
const OTHER_MODEL_URL = "https://huggingface.co/Xenova/another-model/resolve/main/model.onnx";

const pins = async (): Promise<SimilarPins> => ({
  [HOST_EMBED_FILES.script]: { url: SCRIPT_URL, sha256: await sha256Hex(bytesOf(SCRIPT)), bytes: bytesOf(SCRIPT).byteLength },
  [HOST_EMBED_FILES.wasm]: { url: WASM_URL, sha256: await sha256Hex(bytesOf(WASM)), bytes: bytesOf(WASM).byteLength },
});

/** The Cache API, in memory. A match gives a fresh Response each time, as the real one does. */
const fakeCaches = () => {
  const named = new Map<string, Map<string, Response>>();
  const cacheOf = (name: string) => {
    if (!named.has(name)) named.set(name, new Map());
    const entries = named.get(name)!;
    return {
      match: async (url: string) => entries.get(url)?.clone(),
      put: async (url: string, response: Response) => void entries.set(url, response),
      delete: async (key: string | { url: string }) => entries.delete(typeof key === "string" ? key : key.url),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
    };
  };
  return {
    named,
    open: async (name: string) => cacheOf(name) as never,
    has: async (name: string) => named.has(name),
    delete: async (name: string) => named.delete(name),
    kept: (name: string) => [...(named.get(name)?.keys() ?? [])],
  };
};

let caches: ReturnType<typeof fakeCaches>;
let fetchCalls: { url: string; init: RequestInit | undefined }[];
let served: Record<string, string>;
let answer: boolean;

beforeEach(() => {
  notices.length = 0;
  madeNotices.length = 0;
  caches = fakeCaches();
  fetchCalls = [];
  served = { [SCRIPT_URL]: SCRIPT, [WASM_URL]: WASM };
  answer = true;
  vi.stubGlobal("caches", caches);
  // Each body arrives in 4-byte chunks, so progress moves in steps.
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    fetchCalls.push({ url, init });
    const bytes = new Uint8Array(bytesOf(served[url] ?? ""));
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let at = 0; at < bytes.length; at += 4) controller.enqueue(bytes.slice(at, at + 4));
          controller.close();
        },
      }),
    );
  });
  vi.mocked(askToDownloadSimilar).mockReset().mockImplementation(async () => answer);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An app that fails the test if the plugin touches it: the vault, and so `.semantra/`, is not Similar's to change. */
const untouchedApp = () => new Proxy({}, { get: (_target, key) => expect.fail(`Similar touched app.${String(key)}`) }) as never;

const install = async (similar: "ask" | "on" | "off" = "ask") => {
  const settings = { similar };
  const save = vi.fn(async (next: Partial<typeof settings>) => void Object.assign(settings, next));
  const onFetched = vi.fn();
  const made = createPublicSimilar({ app: untouchedApp(), pins: await pins(), settings, save, onFetched });
  return { ...made, settings, save, onFetched };
};

describe("the first use of Similar", () => {
  it("asks once, whoever reads first, then fetches each file, keeps it, and remembers the yes", async () => {
    const { files, settings, save } = await install();
    const [script, wasm] = await Promise.all([files.readAsset(HOST_EMBED_FILES.script), files.readAsset(HOST_EMBED_FILES.wasm)]);
    expect(new TextDecoder().decode(script)).toBe(SCRIPT);
    expect(new TextDecoder().decode(wasm)).toBe(WASM);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
    expect(askToDownloadSimilar).toHaveBeenCalledWith(expect.anything(), 1);
    expect(fetchCalls.map((call) => call.url)).toEqual([SCRIPT_URL, WASM_URL]);
    // Anonymous: no cookies, no referrer to the hosts.
    expect(fetchCalls.every((call) => call.init?.credentials === "omit" && call.init?.referrerPolicy === "no-referrer")).toBe(true);
    expect(caches.kept(SIMILAR_CACHE)).toEqual([SCRIPT_URL, WASM_URL]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(settings.similar).toBe("on");
    expect(notices).toEqual([]);
  });

  it("after a yes, a later read finds the files kept: no question, no fetch", async () => {
    const { files } = await install();
    await files.readAsset(HOST_EMBED_FILES.script);
    await files.readAsset(HOST_EMBED_FILES.wasm);
    fetchCalls.length = 0;
    await files.readAsset(HOST_EMBED_FILES.wasm);
    expect(fetchCalls).toEqual([]);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
  });
});

describe("a download whose hash is not the pinned one", () => {
  it("is refused with the reason, and nothing is kept: not the wrong file", async () => {
    served[SCRIPT_URL] = "THE WORKER"; // the pinned size, other bytes
    const { files } = await install();
    const error = await files.readAsset(HOST_EMBED_FILES.script).catch((reason) => reason);
    expect(isAssetUnavailable(error)).toBe(true);
    expect(error.message).toBe(SIMILAR_WORDS.mismatch);
    expect(caches.kept(SIMILAR_CACHE)).toEqual([]);
  });

  it("does not keep the second file when it is the wrong one, and a retry fetches it again without asking", async () => {
    served[WASM_URL] = "THE RUNTIME, LARGER";
    const { files } = await install();
    await expect(files.readAsset(HOST_EMBED_FILES.wasm)).rejects.toThrow(SIMILAR_WORDS.mismatch);
    expect(caches.kept(SIMILAR_CACHE)).not.toContain(WASM_URL);
    served[WASM_URL] = WASM;
    await files.readAsset(HOST_EMBED_FILES.wasm);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
    expect(caches.kept(SIMILAR_CACHE)).toContain(WASM_URL);
  });
});

describe("a no", () => {
  it("is saved in the settings, downloads nothing, and tells the person once, without an error", async () => {
    answer = false;
    const { files, settings } = await install();
    const error = await files.readAsset(HOST_EMBED_FILES.script).catch((reason) => reason);
    expect(isSimilarDeclined(error)).toBe(true);
    expect(settings.similar).toBe("off");
    expect(fetchCalls).toEqual([]);
    expect(notices).toEqual([SIMILAR_PROMPT.declined]);
  });

  it("is not asked again, and is not announced again", async () => {
    answer = false;
    const { files } = await install();
    await files.readAsset(HOST_EMBED_FILES.script).catch(() => undefined);
    const again = await files.readAsset(HOST_EMBED_FILES.wasm).catch((reason) => reason);
    expect(isSimilarDeclined(again)).toBe(true);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
    expect(notices).toEqual([SIMILAR_PROMPT.declined]);
  });

  it("stays a no after a restart: the saved answer is read, and the question is not shown", async () => {
    const { files } = await install("off");
    expect(isSimilarDeclined(await files.readAsset(HOST_EMBED_FILES.script).catch((reason) => reason))).toBe(true);
    expect(askToDownloadSimilar).not.toHaveBeenCalled();
    expect(notices).toEqual([]);
  });
});

describe("turning Similar on in settings", () => {
  it("fetches without asking, follows the download in one notice that ends, says it is done, and tells the open pane", async () => {
    const { controls, settings, onFetched } = await install();
    await controls.turnOn();
    expect(askToDownloadSimilar).not.toHaveBeenCalled();
    expect(settings.similar).toBe("on");
    expect(caches.kept(SIMILAR_CACHE)).toEqual([SCRIPT_URL, WASM_URL]);
    const [progress] = madeNotices;
    expect(progress!.hidden).toBe(true);
    const percents = progress!.updates.map((message) => Number(/(\d+)%$/.exec(message)![1]));
    expect(progress!.updates.every((message) => message.startsWith("Similar is downloading its runtime, about 1 MB"))).toBe(true);
    expect(percents.length).toBeGreaterThan(1);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(Math.max(...percents)).toBeLessThan(100);
    expect(notices).toEqual([SIMILAR_NOTICES.starting, SIMILAR_NOTICES.done]);
    expect(onFetched).toHaveBeenCalledTimes(1);
  });

  it("a pane that was told no reads the files at once after this yes, without being asked again", async () => {
    answer = false;
    const { files, controls, onFetched } = await install();
    await files.readAsset(HOST_EMBED_FILES.script).catch(() => undefined);
    await controls.turnOn();
    expect(onFetched).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(await files.readAsset(HOST_EMBED_FILES.script))).toBe(SCRIPT);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
  });

  it("a wrong hash says why, keeps nothing, and does not tell the pane there is something to read", async () => {
    served[WASM_URL] = "THE RUNTIME, LARGER";
    const { controls, onFetched } = await install();
    await controls.turnOn();
    expect(notices).toEqual([SIMILAR_NOTICES.starting, SIMILAR_WORDS.mismatch]);
    expect(madeNotices[0]!.hidden).toBe(true);
    expect(caches.kept(SIMILAR_CACHE)).not.toContain(WASM_URL);
    expect(onFetched).not.toHaveBeenCalled();
  });

  it("a download the pane asked for itself (after the question) does not announce itself a second time", async () => {
    const { files, onFetched } = await install();
    await files.readAsset(HOST_EMBED_FILES.script);
    expect(onFetched).not.toHaveBeenCalled();
  });
});

describe("turning Similar off, and removing the downloads", () => {
  it("off keeps what was downloaded, and Similar then answers as a no", async () => {
    const { files, controls, settings } = await install();
    await controls.turnOn();
    controls.turnOff();
    expect(settings.similar).toBe("off");
    expect(caches.kept(SIMILAR_CACHE)).toEqual([SCRIPT_URL, WASM_URL]);
    expect(isSimilarDeclined(await files.readAsset(HOST_EMBED_FILES.script).catch((reason) => reason))).toBe(true);
  });

  it("Remove the downloads clears the Cache API files and the model's, and nothing else: not the vault's .semantra/, not another plugin's model", async () => {
    const { controls, settings } = await install();
    await controls.turnOn();
    const library = await caches.open(MODEL_CACHE);
    await library.put(MODEL_URL, new Response("t"));
    await library.put(OTHER_MODEL_URL, new Response("other plugin's"));
    notices.length = 0;
    await controls.remove();
    expect(caches.kept(SIMILAR_CACHE)).toEqual([]);
    expect(caches.kept(MODEL_CACHE)).toEqual([OTHER_MODEL_URL]);
    // The app (so the vault, so `.semantra/`) is a proxy that fails on any touch: the shared index is not Similar's downloads.
    expect(notices).toEqual([SIMILAR_NOTICES.removed]);
    expect(settings.similar).toBe("ask");
  });

  it("after Remove, the next use asks again", async () => {
    const { files, controls } = await install();
    await controls.turnOn();
    await controls.remove();
    await files.readAsset(HOST_EMBED_FILES.script);
    expect(askToDownloadSimilar).toHaveBeenCalledTimes(1);
  });

  it("Remove while Similar is off keeps it off", async () => {
    const { controls, settings } = await install();
    await controls.turnOn();
    controls.turnOff();
    await controls.remove();
    expect(settings.similar).toBe("off");
  });
});

describe("the status the settings tab reads", () => {
  it("is what is chosen, whether every file is kept, and the runtime's size", async () => {
    const { controls } = await install();
    expect(await controls.status()).toEqual({ mode: "ask", kept: false, megabytes: 1 });
    await controls.turnOn();
    expect(await controls.status()).toEqual({ mode: "on", kept: true, megabytes: 1 });
  });
});
