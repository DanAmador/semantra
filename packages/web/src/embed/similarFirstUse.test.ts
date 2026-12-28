import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSimilarFiles, sha256Hex, type SimilarMode, type SimilarStore } from "../../../obsidian-plugin/src/host/similarFiles";

import { createEmbedNotice } from "@/entities/query/lib/importedConnector/embedNotice";
import { HOST_EMBED_FILES } from "@/entities/query/lib/importedConnector/hostEmbed";
import { createHostEmbedRunner } from "@/entities/query/lib/importedConnector/hostEmbedRunner";
import { serveTasks, type TaskTable } from "@/shared/lib/offThread";

/**
 * The public edition's first Similar use end to end, short of Obsidian itself (tickets 037, 294): the app's
 * embed runner and notice on one side, the plugin's files (`obsidian-plugin/src/host/similarFiles.ts`,
 * which imports no Obsidian) on the other, a made-up network and Worker between. The Worker's text is
 * bundled, as main.js carries it; only the WASM comes off the network. It lives in web's
 * tests because the runner needs web's `@/` paths. The live look in Obsidian is the owner's.
 */
const MODEL = { model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8" };
const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const SCRIPT = "the worker script".repeat(20);
const WASM = "the onnx runtime".repeat(2000);

const fakeWorker = (tasks: TaskTable) => {
  const sent: string[] = [];
  const served = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: (_data: unknown) => {} };
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    postMessage: (data: { task: string }) => {
      sent.push(data.task);
      queueMicrotask(() => served.onmessage?.({ data } as MessageEvent));
    },
    terminate: vi.fn(),
  };
  served.postMessage = (data) => queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
  serveTasks(tasks, served);
  return { worker: worker as unknown as Worker, sent };
};

const setup = async (answer: boolean) => {
  const pin = async (text: string, url: string) => ({ url, sha256: await sha256Hex(bytesOf(text)), bytes: bytesOf(text).byteLength });
  const pins = { [HOST_EMBED_FILES.wasm]: await pin(WASM, "https://cdn.jsdelivr.net/npm/onnxruntime-web@1/dist/ort.wasm") };
  const bodies: Record<string, string> = { [pins[HOST_EMBED_FILES.wasm].url]: WASM };
  const kept = new Map<string, ArrayBuffer>();
  const store: SimilarStore = {
    has: async (url) => kept.has(url),
    get: async (url) => kept.get(url) ?? null,
    put: async (url, bytes) => void kept.set(url, bytes),
    remove: async (url) => void kept.delete(url),
    prune: async () => undefined,
  };
  let mode: SimilarMode = "ask";
  const ask = vi.fn(async () => answer);
  const files = createSimilarFiles({
    pins,
    bundled: { [HOST_EMBED_FILES.script]: SCRIPT },
    store,
    fetch: async (url) => {
      const all = new Uint8Array(bytesOf(bodies[url]!));
      let at = 0;
      return {
        ok: true,
        status: 200,
        body: {
          getReader: () => ({
            read: async () => {
              if (at >= all.length) return { done: true, value: undefined };
              const value = all.slice(at, at + 1024);
              at += value.length;
              return { done: false, value };
            },
            cancel: async () => undefined,
          }),
        },
        arrayBuffer: async () => all.buffer,
      } as never;
    },
    sha256: sha256Hex,
    mode: { get: () => mode, set: (next) => void (mode = next) },
    ask,
  });
  const toast = { loading: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() };
  return { files, ask, toast, notice: createEmbedNotice(toast as never), mode: () => mode, kept };
};

describe("the public edition's first Similar use (ticket 037)", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks, downloads with progress on the Similar notice, then starts the Worker and loads the model", async () => {
    const { files, ask, toast, notice, mode } = await setup(true);
    const { worker, sent } = fakeWorker({ runtime: () => true, load: async () => true, embed: async () => new Float32Array([1, 0]) });
    const makeWorker = vi.fn(() => worker);
    const runner = createHostEmbedRunner(files.readAsset, makeWorker, notice);

    await expect(runner.run("load", MODEL)).resolves.toBe(true);

    expect(ask).toHaveBeenCalledOnce();
    expect(mode()).toBe("on");
    expect(sent).toEqual(["runtime", "load"]);
    const shown = toast.loading.mock.calls.map(([message]) => message as string);
    expect(shown[0]).toBe("Similar is starting.");
    const downloading = shown.filter((message) => message.startsWith("Similar is downloading its runtime"));
    expect(downloading.length).toBeGreaterThan(2);
    expect(downloading.at(-1)).toMatch(/· (9\d|[5-8]\d)%$/);
    expect(toast.success).toHaveBeenCalledWith("Similar is ready.", expect.anything());
    expect(toast.error).not.toHaveBeenCalled();

    // The next embed reads what is kept: no second question, no second download.
    await runner.run("embed", { ...MODEL, text: "a note" });
    expect(ask).toHaveBeenCalledOnce();
  });

  it("leaves everything working when the answer is no: no Worker, no download, no error on the screen", async () => {
    const { files, ask, toast, notice, mode, kept } = await setup(false);
    const makeWorker = vi.fn();
    const runner = createHostEmbedRunner(files.readAsset, makeWorker, notice);

    await expect(runner.run("load", MODEL)).rejects.toThrow("Similar is off.");
    await expect(runner.run("embed", { ...MODEL, text: "x" })).rejects.toThrow("Similar is off.");

    expect(ask).toHaveBeenCalledOnce();
    expect(mode()).toBe("off");
    expect(kept.size).toBe(0);
    expect(makeWorker).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("turned on later in settings, the same runner then works with no question", async () => {
    const { files, ask, notice } = await setup(false);
    const { worker } = fakeWorker({ runtime: () => true, load: async () => true });
    const runner = createHostEmbedRunner(files.readAsset, () => worker, notice);
    await expect(runner.run("load", MODEL)).rejects.toThrow("Similar is off.");

    await files.turnOn();
    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    expect(ask).toHaveBeenCalledOnce();
  });
});
