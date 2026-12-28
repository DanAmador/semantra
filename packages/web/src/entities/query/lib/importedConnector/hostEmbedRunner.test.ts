import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmbedNotice } from "./embedNotice";
import { AssetUnavailableError, HOST_EMBED_FILES, SimilarDeclinedError, wordedEmbedError } from "./hostEmbed";
import { createHostEmbedRunner } from "./hostEmbedRunner";

import { postProgress, serveTasks, type TaskTable } from "@/shared/lib/offThread";

const MODEL = { model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8" };

/** A Worker in this thread that serves `tasks`, and remembers what it was sent. */
const fakeWorker = (tasks: TaskTable) => {
  const sent: { task: string; input: unknown }[] = [];
  const served = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: (_data: unknown) => {} };
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    postMessage: (data: { task: string; input: unknown }) => {
      sent.push({ task: data.task, input: data.input });
      queueMicrotask(() => served.onmessage?.({ data } as MessageEvent));
    },
    terminate: vi.fn(),
  };
  served.postMessage = (data) => queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
  serveTasks(tasks, served);
  return { worker: worker as unknown as Worker & typeof worker, sent, served };
};

const files = (missing: string[] = []) =>
  vi.fn(async (name: string) => {
    if (missing.includes(name)) throw new Error(`${name} is missing.`);
    return new TextEncoder().encode(name).buffer as ArrayBuffer;
  });

describe("createHostEmbedRunner (ticket 022)", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads nothing and starts nothing until the first task", () => {
    const readAsset = files();
    const makeWorker = vi.fn();
    createHostEmbedRunner(readAsset, makeWorker);
    expect(readAsset).not.toHaveBeenCalled();
    expect(makeWorker).not.toHaveBeenCalled();
  });

  it("reads the Worker and its WASM through the host, starts it from a Blob URL, and sends the WASM first", async () => {
    const readAsset = files();
    const { worker, sent } = fakeWorker({
      runtime: () => true,
      load: async () => true,
      embed: async () => new Float32Array([1, 0]),
    });
    const makeWorker = vi.fn(() => worker);
    const runner = createHostEmbedRunner(readAsset, makeWorker);

    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    await expect(runner.run("embed", { ...MODEL, text: "hello" })).resolves.toEqual(new Float32Array([1, 0]));

    expect(readAsset.mock.calls.map(([name]) => name).sort()).toEqual([HOST_EMBED_FILES.wasm, HOST_EMBED_FILES.script].sort());
    expect(makeWorker).toHaveBeenCalledTimes(1);
    expect(makeWorker).toHaveBeenCalledWith("blob:fake");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    expect(sent.map(({ task }) => task)).toEqual(["runtime", "load", "embed"]);
    const wasm = (sent[0]!.input as { wasm: ArrayBuffer }).wasm;
    expect(new TextDecoder().decode(wasm)).toBe(HOST_EMBED_FILES.wasm);
  });

  it("says which file is missing, starts no Worker, and tries again on the next task", async () => {
    const readAsset = files([HOST_EMBED_FILES.script]);
    const makeWorker = vi.fn();
    const runner = createHostEmbedRunner(readAsset, makeWorker);

    await expect(runner.run("load", MODEL)).rejects.toThrow(
      "Similar could not start: semantra-embed-worker.js is missing from the plugin folder. Reinstall the plugin.",
    );
    expect(makeWorker).not.toHaveBeenCalled();
    await expect(runner.run("load", MODEL)).rejects.toThrow("is missing from the plugin folder");
    expect(readAsset.mock.calls.filter(([name]) => name === HOST_EMBED_FILES.script)).toHaveLength(2);
  });

  it("reports a Worker that will not start in words, and revokes its URL", async () => {
    const runner = createHostEmbedRunner(files(), () => {
      throw new DOMException("blocked", "SecurityError");
    });
    await expect(runner.run("load", MODEL)).rejects.toThrow("Similar could not start its embedding worker.");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
  });

  it("reports a Worker that dies while starting in words, and starts a new one next time", async () => {
    const dead = fakeWorker({});
    dead.worker.postMessage = () => queueMicrotask(() => dead.worker.onerror?.(new Event("error")));
    const alive = fakeWorker({ runtime: () => true, load: async () => true });
    const makeWorker = vi.fn().mockReturnValueOnce(dead.worker).mockReturnValueOnce(alive.worker);
    const runner = createHostEmbedRunner(files(), makeWorker);

    await expect(runner.run("load", MODEL)).rejects.toThrow("Similar could not start its embedding worker.");
    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    expect(makeWorker).toHaveBeenCalledTimes(2);
  });

  it("stop ends the Worker and fails what it was doing; the next task starts a new one", async () => {
    const busy = fakeWorker({ runtime: () => true, load: () => new Promise(() => {}) });
    const fresh = fakeWorker({ runtime: () => true, load: async () => true });
    const makeWorker = vi.fn().mockReturnValueOnce(busy.worker).mockReturnValueOnce(fresh.worker);
    const runner = createHostEmbedRunner(files(), makeWorker);

    const waiting = runner.run("load", MODEL);
    await vi.waitFor(() => expect(busy.sent.map(({ task }) => task)).toEqual(["runtime", "load"]));
    runner.stop();
    await expect(waiting).rejects.toThrow("Similar stopped: the Semantra view closed.");
    expect(busy.worker.terminate).toHaveBeenCalledOnce();
    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    expect(makeWorker).toHaveBeenCalledTimes(2);
  });

  it("starts no Worker when stopped while the files are still being read", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const readAsset = vi.fn(async (name: string) => {
      await held;
      return new TextEncoder().encode(name).buffer as ArrayBuffer;
    });
    const later = fakeWorker({ runtime: () => true, load: async () => true });
    const makeWorker = vi.fn(() => later.worker);
    const runner = createHostEmbedRunner(readAsset, makeWorker);

    const waiting = runner.run("load", MODEL);
    await vi.waitFor(() => expect(readAsset).toHaveBeenCalledTimes(2));
    runner.stop();
    release();
    await expect(waiting).rejects.toThrow("Similar stopped: the Semantra view closed.");
    expect(makeWorker).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    // The view opens again: one new start, one Worker.
    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    expect(makeWorker).toHaveBeenCalledOnce();
  });

  it("shares one start between two first tasks", async () => {
    const readAsset = files();
    const { worker, sent } = fakeWorker({ runtime: () => true, load: async () => true, embed: async () => new Float32Array([1]) });
    const makeWorker = vi.fn(() => worker);
    const runner = createHostEmbedRunner(readAsset, makeWorker);
    await Promise.all([runner.run("load", MODEL), runner.run("embed", { ...MODEL, text: "x" })]);
    expect(makeWorker).toHaveBeenCalledOnce();
    expect(readAsset).toHaveBeenCalledTimes(2);
    expect(sent.filter(({ task }) => task === "runtime")).toHaveLength(1);
  });

  it("ends a Worker whose runtime fails, before the next start makes another", async () => {
    const broken = fakeWorker({
      runtime: () => {
        throw new Error("Similar could not start: this onnxruntime has no WASM backend.");
      },
    });
    const fine = fakeWorker({ runtime: () => true, load: async () => true });
    const makeWorker = vi.fn().mockReturnValueOnce(broken.worker).mockReturnValueOnce(fine.worker);
    const runner = createHostEmbedRunner(files(), makeWorker);

    await expect(runner.run("load", MODEL)).rejects.toThrow("Similar could not start its embedding worker.");
    expect(broken.worker.terminate).toHaveBeenCalledOnce();
    await expect(runner.run("load", MODEL)).resolves.toBe(true);
    // Stopping now ends the new Worker only.
    runner.stop();
    expect(fine.worker.terminate).toHaveBeenCalledOnce();
    expect(broken.worker.terminate).toHaveBeenCalledOnce();
  });

  it("a crash answered after a stop and a new start does not clear that start (no second Worker)", async () => {
    const first = fakeWorker({ runtime: () => true, load: () => new Promise(() => {}) });
    const second = fakeWorker({ runtime: () => true, load: async () => true });
    const third = fakeWorker({ runtime: () => true, load: async () => true });
    const makeWorker = vi.fn().mockReturnValueOnce(first.worker).mockReturnValueOnce(second.worker).mockReturnValueOnce(third.worker);
    const runner = createHostEmbedRunner(files(), makeWorker);

    const waiting = runner.run("load", MODEL);
    await vi.waitFor(() => expect(first.sent.map(({ task }) => task)).toEqual(["runtime", "load"]));
    // In one turn: the first Worker crashes, the view closes and opens again, and a task starts anew.
    first.worker.onerror?.(new Event("error"));
    runner.stop();
    const next = runner.run("load", MODEL);
    await expect(waiting).rejects.toThrow();
    // A task after the crash's rejection settled must reuse the new start, not begin a third.
    const after = runner.run("load", MODEL);
    await expect(next).resolves.toBe(true);
    await expect(after).resolves.toBe(true);
    expect(makeWorker).toHaveBeenCalledTimes(2);
  });

  it("passes the Worker's own error on, as it was worded there", async () => {
    const { worker } = fakeWorker({
      runtime: () => true,
      load: async () => {
        throw wordedEmbedError(new TypeError("Failed to fetch"), true);
      },
    });
    const runner = createHostEmbedRunner(files(), () => worker);
    await expect(runner.run("load", MODEL)).rejects.toThrow(
      "Similar could not download its model from Hugging Face. Check the connection and try again.",
    );
  });
});

describe("wordedEmbedError", () => {
  it("says a download failed when offline or when the request failed", () => {
    expect(wordedEmbedError(new Error("anything"), false).message).toMatch(/could not download its model/);
    expect(wordedEmbedError(new TypeError("Failed to fetch"), true).message).toMatch(/could not download its model/);
  });

  it("keeps any other error as the library wrote it", () => {
    const error = new Error("Unsupported model type: bert");
    expect(wordedEmbedError(error, true)).toBe(error);
  });
});

describe("what a person is told while Similar starts on a host (Task 15)", () => {
  const toast = () => ({ loading: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() });
  const lines = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call) => call.map(String).join(" "));

  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("logs each stage of a start: the files with their sizes, the Worker, the runtime, the model", async () => {
    const big = vi.fn(async (name: string) => new ArrayBuffer(name === HOST_EMBED_FILES.script ? 21_400_000 : 6_500_000));
    const fake = fakeWorker({
      runtime: () => true,
      load: async (input: typeof MODEL) => {
        postProgress({ kind: "loading", model: input.model, dtype: input.dtype }, fake.served);
        postProgress({ kind: "ready", ms: 90 }, fake.served);
        return true;
      },
    });
    const runner = createHostEmbedRunner(big, () => fake.worker, createEmbedNotice(toast() as never));
    await runner.run("load", MODEL);
    expect(lines(vi.mocked(console.debug))).toEqual([
      "Semantra: Similar is reading its worker files.",
      "Semantra: Similar read semantra-embed-worker.js (21.4 MB) and ort-wasm-simd-threaded.asyncify.wasm (6.5 MB).",
      "Semantra: Similar worker started.",
      "Semantra: Similar runtime accepted by the worker.",
      "Semantra: Similar model load started (Xenova/paraphrase-multilingual-MiniLM-L12-v2, q8).",
      "Semantra: Similar model ready in 90 ms.",
    ]);
  });

  it("shows starting, then the download with a percent, then ready, in one notice", async () => {
    const t = toast();
    const fake = fakeWorker({
      runtime: () => true,
      load: async () => {
        postProgress({ kind: "download", loaded: 57_000_000, total: 135_000_000 }, fake.served);
        // The Worker's message reaches the page before its answer.
        await new Promise((resolve) => setTimeout(resolve, 0));
        return true;
      },
    });
    const runner = createHostEmbedRunner(files(), () => fake.worker, createEmbedNotice(t as never));
    await runner.run("load", MODEL);
    expect(t.loading.mock.calls.map(([text]) => text)).toEqual([
      "Similar is starting.",
      "Similar is downloading its model, about 135 MB, the first time only · 42%",
    ]);
    expect(t.loading.mock.calls.every(([, options]) => options.id === "semantra-similar")).toBe(true);
    expect(t.success).toHaveBeenCalledWith("Similar is ready.", expect.objectContaining({ id: "semantra-similar" }));
    expect(t.error).not.toHaveBeenCalled();
  });

  it("shows no ready notice for a model that was already in the cache", async () => {
    const t = toast();
    const fake = fakeWorker({ runtime: () => true, load: async () => true, embed: async () => new Float32Array([1]) });
    const runner = createHostEmbedRunner(files(), () => fake.worker, createEmbedNotice(t as never));
    await runner.run("load", MODEL);
    await runner.run("embed", { ...MODEL, text: "x" });
    expect(t.loading).toHaveBeenCalledTimes(1);
    expect(t.success).not.toHaveBeenCalled();
    expect(t.dismiss).toHaveBeenCalledWith("semantra-similar");
  });

  it("shows a missing file's words once, with where the details are, however many tasks waited", async () => {
    const t = toast();
    const runner = createHostEmbedRunner(files([HOST_EMBED_FILES.script]), vi.fn(), createEmbedNotice(t as never));
    const outcomes = await Promise.allSettled([runner.run("load", MODEL), runner.run("embed", { ...MODEL, text: "x" })]);
    expect(outcomes.every(({ status }) => status === "rejected")).toBe(true);
    expect(t.error).toHaveBeenCalledTimes(1);
    expect(t.error).toHaveBeenCalledWith(
      "Similar could not start: semantra-embed-worker.js is missing from the plugin folder. Reinstall the plugin. Details in the developer console.",
      expect.objectContaining({ id: "semantra-similar", duration: Infinity }),
    );
  });

  it("shows a Worker that would not start, and a model that would not download, in words", async () => {
    const t = toast();
    const broken = createHostEmbedRunner(
      files(),
      () => {
        throw new DOMException("blocked", "SecurityError");
      },
      createEmbedNotice(t as never),
    );
    await expect(broken.run("load", MODEL)).rejects.toThrow();
    expect(t.error).toHaveBeenLastCalledWith(
      "Similar could not start its embedding worker. Details in the developer console.",
      expect.anything(),
    );

    const offline = toast();
    const fake = fakeWorker({
      runtime: () => true,
      load: async () => {
        throw wordedEmbedError(new TypeError("Failed to fetch"), true);
      },
    });
    const runner = createHostEmbedRunner(files(), () => fake.worker, createEmbedNotice(offline as never));
    await expect(runner.run("load", MODEL)).rejects.toThrow();
    expect(offline.error).toHaveBeenCalledWith(
      "Similar could not download its model from Hugging Face. Check the connection and try again. Details in the developer console.",
      expect.anything(),
    );
  });

  it("logs what a Worker that cannot load its script reports", async () => {
    const dead = fakeWorker({});
    const listeners: Record<string, (event: unknown) => void> = {};
    (dead.worker as unknown as { addEventListener: unknown }).addEventListener = (type: string, listener: (event: unknown) => void) => {
      listeners[type] = listener;
    };
    dead.worker.postMessage = () => {
      listeners.error?.({ message: "Failed to load module script", filename: "blob:fake", lineno: 1 });
      queueMicrotask(() => dead.worker.onerror?.(new Event("error")));
    };
    const runner = createHostEmbedRunner(files(), () => dead.worker, createEmbedNotice(toast() as never));
    await expect(runner.run("load", MODEL)).rejects.toThrow();
    expect(console.warn).toHaveBeenCalledWith("Semantra: Similar's worker reported an error.", "Failed to load module script", "blob:fake", 1);
  });

  it("stop removes the notice, and the stopped task is not reported as a failure", async () => {
    const t = toast();
    const busy = fakeWorker({ runtime: () => true, load: () => new Promise(() => {}) });
    const runner = createHostEmbedRunner(files(), () => busy.worker, createEmbedNotice(t as never));
    const waiting = runner.run("load", MODEL);
    await vi.waitFor(() => expect(busy.sent.map(({ task }) => task)).toEqual(["runtime", "load"]));
    runner.stop();
    await expect(waiting).rejects.toThrow("Similar stopped");
    expect(t.dismiss).toHaveBeenCalledWith("semantra-similar");
    expect(t.error).not.toHaveBeenCalled();
  });

  it("writes no note text to the console", async () => {
    const fake = fakeWorker({ runtime: () => true, load: async () => true, embed: async () => new Float32Array([1]) });
    const runner = createHostEmbedRunner(files(), () => fake.worker, createEmbedNotice(toast() as never));
    await runner.run("embed", { ...MODEL, text: "my private diary entry" });
    const written = [...vi.mocked(console.debug).mock.calls, ...vi.mocked(console.warn).mock.calls].flat().map(String).join("\n");
    expect(written).not.toContain("private diary");
  });
});

describe("a host that fetches the files (the public edition, ticket 037)", () => {
  const toast = () => ({ loading: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() });
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("passes the person's no on as it is, starts no Worker, and shows nothing", async () => {
    const t = toast();
    const readAsset = vi.fn(async () => {
      throw new SimilarDeclinedError();
    });
    const makeWorker = vi.fn();
    const runner = createHostEmbedRunner(readAsset, makeWorker, createEmbedNotice(t as never));

    await expect(runner.run("load", MODEL)).rejects.toBeInstanceOf(SimilarDeclinedError);
    expect(makeWorker).not.toHaveBeenCalled();
    expect(t.error).not.toHaveBeenCalled();
    expect(t.dismiss).toHaveBeenLastCalledWith("semantra-similar");
  });

  it("keeps a host's worded reason (a download that failed) instead of 'missing from the plugin folder'", async () => {
    const t = toast();
    const reason = "Similar could not download its runtime. Check the connection and try again.";
    const readAsset = vi.fn(async () => {
      throw new AssetUnavailableError(reason);
    });
    const runner = createHostEmbedRunner(readAsset, vi.fn(), createEmbedNotice(t as never));
    await expect(runner.run("load", MODEL)).rejects.toThrow(reason);
    expect(t.error).toHaveBeenCalledWith(`${reason} Details in the developer console.`, expect.objectContaining({ id: "semantra-similar" }));
  });

  it("hands each read a progress callback, and the notice shows the runtime download", async () => {
    const t = toast();
    const fake = fakeWorker({ runtime: () => true, load: async () => true });
    const readAsset = vi.fn(async (name: string, onProgress?: (loaded: number, total: number) => void) => {
      onProgress?.(13_400_000, 26_900_000);
      return new TextEncoder().encode(name).buffer as ArrayBuffer;
    });
    const runner = createHostEmbedRunner(readAsset, () => fake.worker, createEmbedNotice(t as never));
    await runner.run("load", MODEL);
    expect(readAsset).toHaveBeenCalledWith(HOST_EMBED_FILES.script, expect.any(Function));
    expect(readAsset).toHaveBeenCalledWith(HOST_EMBED_FILES.wasm, expect.any(Function));
    expect(t.loading).toHaveBeenCalledWith(
      "Similar is downloading its runtime, about 27 MB, the first time only · 49%",
      expect.objectContaining({ id: "semantra-similar" }),
    );
  });
});
