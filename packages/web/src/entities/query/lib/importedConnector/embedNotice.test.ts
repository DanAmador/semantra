import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmbedNotice, noticed } from "./embedNotice";
import { SimilarDeclinedError } from "./hostEmbed";

const fakeToast = () => ({
  loading: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
});

const setup = () => {
  const toast = fakeToast();
  const notice = createEmbedNotice(toast as never);
  return { toast, notice };
};

const ID = "semantra-similar";
const MB = 1_000_000;

describe("the Similar start notice", () => {
  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("says Similar is starting, once, under one id", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.begin();
    expect(toast.loading).toHaveBeenCalledTimes(1);
    expect(toast.loading).toHaveBeenCalledWith("Similar is starting.", expect.objectContaining({ id: ID }));
  });

  it("updates the same notice with the size and the percent while the model downloads", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.progress({ kind: "download", loaded: 57 * MB, total: 135 * MB });
    expect(toast.loading).toHaveBeenLastCalledWith(
      "Similar is downloading its model, about 135 MB, the first time only · 42%",
      expect.objectContaining({ id: ID }),
    );
    // A percent never runs backwards when another file starts and the total grows.
    notice.progress({ kind: "download", loaded: 60 * MB, total: 200 * MB });
    expect(toast.loading).toHaveBeenLastCalledWith(
      "Similar is downloading its model, about 200 MB, the first time only · 42%",
      expect.objectContaining({ id: ID }),
    );
  });

  it("says Similar is ready, briefly, when a download happened", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.progress({ kind: "download", loaded: 1 * MB, total: 135 * MB });
    notice.succeeded();
    expect(toast.success).toHaveBeenCalledWith("Similar is ready.", expect.objectContaining({ id: ID, duration: expect.any(Number) }));
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("shows no ready notice for a warm cache: the starting notice just goes", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.succeeded();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenCalledWith(ID);
  });

  it("shows nothing again after the first start answered", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.succeeded();
    toast.loading.mockClear();
    notice.begin();
    notice.progress({ kind: "download", loaded: 1, total: 2 });
    notice.failed(new Error("a note the model choked on"));
    expect(toast.loading).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("shows the worded reason and where the details are, until dismissed, and only once per start", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.failed(new Error("Similar could not download its model from Hugging Face. Check the connection and try again."));
    notice.failed(new Error("Similar could not download its model from Hugging Face. Check the connection and try again."));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "Similar could not download its model from Hugging Face. Check the connection and try again. Details in the developer console.",
      expect.objectContaining({ id: ID, duration: Infinity }),
    );
    expect(console.warn).toHaveBeenCalledWith("Semantra: Similar could not start.", expect.any(Error));
  });

  it("ends a message the library wrote without a full stop before adding the pointer", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.failed(new Error("Unsupported model type: bert"));
    expect(toast.error).toHaveBeenCalledWith("Unsupported model type: bert. Details in the developer console.", expect.anything());
  });

  it("starts a new notice when the next task tries again after a failure, and fails it once more", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.failed(new Error("first"));
    notice.begin();
    expect(toast.loading).toHaveBeenCalledTimes(2);
    notice.failed(new Error("second"));
    expect(toast.error).toHaveBeenCalledTimes(2);
  });

  it("says a failure that came before any task ran, once, however often it is asked", () => {
    const { toast, notice } = setup();
    notice.unavailable(new Error("Similar is not available here: this host does not keep its embedding files."));
    notice.unavailable(new Error("Similar is not available here: this host does not keep its embedding files."));
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("reset removes the notice, and a task that fails after it is not reported", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.reset();
    expect(toast.dismiss).toHaveBeenCalledWith(ID);
    notice.failed(new Error("Similar stopped: the Semantra view closed."));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("logs each stage the worker reports, with the model and the time, and never text", () => {
    const { notice } = setup();
    notice.progress({ kind: "loading", model: "Xenova/m", dtype: "q8" });
    notice.progress({ kind: "download", loaded: 1 * MB, total: 135 * MB });
    notice.progress({ kind: "download", loaded: 2 * MB, total: 135 * MB });
    notice.progress({ kind: "ready", ms: 812 });
    const lines = vi.mocked(console.debug).mock.calls.map((call) => call.join(" "));
    expect(lines).toEqual([
      "Semantra: Similar model load started (Xenova/m, q8).",
      "Semantra: Similar is downloading its model (about 135 MB).",
      "Semantra: Similar model ready in 812 ms.",
    ]);
  });
});

describe("noticed", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("begins before the task, and reports its answer or its failure", async () => {
    const { toast, notice } = setup();
    const ok = noticed(async (value: number) => value * 2, notice);
    await expect(ok(2)).resolves.toBe(4);
    expect(toast.loading).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith(ID);

    const second = setup();
    const bad = noticed(async () => Promise.reject(new Error("no model")), second.notice);
    await expect(bad()).rejects.toThrow("no model");
    expect(second.toast.error).toHaveBeenCalledOnce();
  });
});

describe("the Similar notice while the vault's notes are read", () => {
  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("says how far the pass is, on the same notice, with no em dash", () => {
    const { toast, notice } = setup();
    notice.reading(37, 232);
    notice.reading(38, 232);
    expect(toast.loading).toHaveBeenNthCalledWith(1, "Similar is reading your notes · 37 of 232", expect.objectContaining({ id: ID }));
    expect(toast.loading).toHaveBeenNthCalledWith(2, "Similar is reading your notes · 38 of 232", expect.objectContaining({ id: ID }));
    for (const [message] of toast.loading.mock.calls) expect(message).not.toContain("—");
  });

  it("says Similar is ready, briefly, when the vault's meaning is published", () => {
    const { toast, notice } = setup();
    notice.reading(232, 232);
    notice.vaultReady();
    expect(toast.success).toHaveBeenCalledWith("Similar is ready.", expect.objectContaining({ id: ID, duration: expect.any(Number) }));
  });

  it("says nothing is ready when no pass was reading", () => {
    const { toast, notice } = setup();
    notice.vaultReady();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("takes the progress away when a pass ends with nothing to publish", () => {
    const { toast, notice } = setup();
    notice.reading(3, 10);
    notice.readingStopped();
    expect(toast.dismiss).toHaveBeenCalledWith(ID);
    toast.dismiss.mockClear();
    notice.readingStopped();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("words a failure over the progress, and shows no progress after it", () => {
    const { toast, notice } = setup();
    notice.reading(3, 10);
    notice.unavailable(new Error("The model ran out of memory"));
    expect(toast.error).toHaveBeenCalledWith("The model ran out of memory. Details in the developer console.", expect.objectContaining({ id: ID, duration: Infinity }));
    toast.loading.mockClear();
    notice.reading(4, 10);
    expect(toast.loading).not.toHaveBeenCalled();
  });

  it("reset removes the progress too", () => {
    const { toast, notice } = setup();
    notice.reading(3, 10);
    notice.reset();
    expect(toast.dismiss).toHaveBeenCalledWith(ID);
  });

  it("shows the first of a pass as 0 of M, and then each whole percent, never every note", () => {
    const { toast, notice } = setup();
    notice.reading(0, 5000);
    for (let done = 1; done <= 5000; done += 1) notice.reading(done, 5000);
    // 0 of M, one write per whole percent (1 to 100), no more.
    expect(toast.loading.mock.calls.length).toBeLessThanOrEqual(101);
    expect(toast.loading).toHaveBeenNthCalledWith(1, "Similar is reading your notes \u00b7 0 of 5000", expect.objectContaining({ id: ID }));
    expect(toast.loading).toHaveBeenLastCalledWith("Similar is reading your notes \u00b7 5000 of 5000", expect.objectContaining({ id: ID }));
  });

  it("words a failure in a pass whatever phase the model's start is in, from the real ok phase", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.succeeded();
    expect(toast.dismiss).toHaveBeenCalledWith(ID);
    notice.reading(3, 10);
    // `unavailable` says nothing once the model has loaded; this does.
    notice.unavailable(new Error("ignored in ok"));
    expect(toast.error).not.toHaveBeenCalled();
    notice.readingFailed(new Error("The model ran out of memory."));
    expect(toast.error).toHaveBeenCalledWith(
      "Similar stopped reading your notes: The model ran out of memory. Details in the developer console.",
      expect.objectContaining({ id: ID, duration: Infinity }),
    );
    // And the progress is gone: a later readingStopped has nothing to take away.
    toast.dismiss.mockClear();
    notice.readingStopped();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("does not word a model that would not load a second time", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.failed(new Error("Could not download the model"));
    toast.error.mockClear();
    notice.readingFailed(new Error("the embedding model stopped or would not load"));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says a pass that left notes without a vector is ready for the rest, not for the vault", () => {
    const { toast, notice } = setup();
    notice.reading(10, 10);
    notice.vaultReady(2);
    expect(toast.success).toHaveBeenCalledWith(
      "Similar is ready, but 2 notes could not be read. Details in the developer console.",
      expect.objectContaining({ id: ID }),
    );
    for (const [message] of toast.success.mock.calls) expect(message).not.toContain("\u2014");
  });
});


describe("the Similar notice in the public edition (ticket 037)", () => {
  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the runtime download with its size and a whole percent, each percent once", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.fetching(0, 27 * MB);
    notice.fetching(MB / 10, 27 * MB);
    notice.fetching(13.5 * MB, 27 * MB);
    notice.fetching(13.6 * MB, 27 * MB);
    const shown = toast.loading.mock.calls.map(([message]) => message);
    expect(shown).toEqual([
      "Similar is starting.",
      "Similar is downloading its runtime, about 27 MB, the first time only · 0%",
      "Similar is downloading its runtime, about 27 MB, the first time only · 50%",
    ]);
  });

  it("says nothing of a download when no start is on, and never reaches 100% before it is done", () => {
    const { toast, notice } = setup();
    notice.fetching(1, 2);
    expect(toast.loading).not.toHaveBeenCalled();
    notice.begin();
    notice.fetching(27 * MB, 27 * MB);
    expect(toast.loading).toHaveBeenLastCalledWith(expect.stringContaining("99%"), expect.anything());
  });

  it("says Similar is ready after a runtime download that the model followed", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.fetching(10 * MB, 27 * MB);
    notice.succeeded();
    expect(toast.success).toHaveBeenCalledWith("Similar is ready.", expect.objectContaining({ id: ID }));
  });

  it("is quiet when the person said no: the notice goes, no error is shown, and a later pass is not worded as a failure", () => {
    const { toast, notice } = setup();
    notice.reading(0, 40);
    notice.begin();
    notice.failed(new SimilarDeclinedError());
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenLastCalledWith(ID);
    notice.readingFailed(new Error("the embedding model stopped or would not load"));
    notice.reading(1, 40);
    notice.readingStopped();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.loading).toHaveBeenCalledTimes(2);
  });

  it("starts again after a no, when the person turns Similar on later", () => {
    const { toast, notice } = setup();
    notice.begin();
    notice.failed(new SimilarDeclinedError());
    notice.begin();
    expect(toast.loading).toHaveBeenLastCalledWith("Similar is starting.", expect.objectContaining({ id: ID }));
    notice.failed(new Error("Similar could not download its runtime."));
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});

describe("another writer is indexing the vault (ticket 031)", () => {
  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("says the command line is indexing, how far it is, under the Similar notice's id", () => {
    const { toast, notice } = setup();
    notice.elsewhere("cli 0.1.0", 120, 500);
    expect(toast.loading).toHaveBeenCalledWith("Indexing from the command line, 120 of 500", expect.objectContaining({ id: ID }));
    notice.elsewhere("cli 0.1.0", 0, 0);
    expect(toast.loading).toHaveBeenLastCalledWith("Indexing from the command line", expect.objectContaining({ id: ID }));
  });

  it("names another Semantra window as such, and is not worded as a command line", () => {
    const { toast, notice } = setup();
    notice.elsewhere("plugin 0.1.0", 3, 9);
    expect(toast.loading).toHaveBeenCalledWith("Another Semantra window is indexing this vault, 3 of 9", expect.objectContaining({ id: ID }));
  });

  it("ends as a pass does: ready when the vault is, gone when it is stopped, and quiet after a no", () => {
    const { toast, notice } = setup();
    notice.elsewhere("cli 0.1.0", 1, 2);
    notice.vaultReady(0);
    expect(toast.success).toHaveBeenCalledWith("Similar is ready.", expect.objectContaining({ id: ID }));
    notice.elsewhere("cli 0.1.0", 1, 2);
    notice.readingStopped();
    expect(toast.dismiss).toHaveBeenLastCalledWith(ID);
    const declined = setup();
    declined.notice.failed(new SimilarDeclinedError());
    declined.notice.begin();
    declined.notice.failed(new SimilarDeclinedError());
    declined.toast.loading.mockClear();
    declined.notice.elsewhere("cli 0.1.0", 1, 2);
    expect(declined.toast.loading).not.toHaveBeenCalled();
  });

  it("tells a listener about embedding work: a download step of the model, of the public files, and nothing else", () => {
    const { notice } = setup();
    const worked = vi.fn();
    const stop = notice.onWork(worked);
    notice.begin();
    notice.progress({ kind: "download", loaded: MB, total: 135 * MB });
    notice.fetching(MB, 27 * MB);
    expect(worked).toHaveBeenCalledTimes(2);
    notice.reading(1, 2);
    expect(worked).toHaveBeenCalledTimes(2);
    stop();
    notice.progress({ kind: "download", loaded: 2 * MB, total: 135 * MB });
    expect(worked).toHaveBeenCalledTimes(2);
  });
});

describe("a grouping by meaning waits for the notes", () => {
  const WAITING = "Reading your notes. Groups appear when it is done.";
  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("says so on the same notice, with the count and a Cancel that leaves the reading on", () => {
    const { toast, notice } = setup();
    notice.reading(3, 10);
    const cancel = vi.fn(() => notice.waitForGroups(null));
    notice.waitForGroups(cancel);
    notice.reading(5, 10);
    const [message, options] = toast.loading.mock.lastCall!;
    expect(message).toBe(WAITING);
    expect(options).toMatchObject({ id: ID, description: "5 of 10", action: { label: "Cancel" } });

    const event = { preventDefault: vi.fn() };
    options.action.onClick(event);
    expect(cancel).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(toast.loading).toHaveBeenLastCalledWith("Similar is reading your notes · 5 of 10", { id: ID, description: undefined, action: undefined });
  });

  it("goes without a word when the notes are read: the groups say it", () => {
    const { toast, notice } = setup();
    notice.waitForGroups(vi.fn());
    notice.reading(10, 10);
    notice.vaultReady();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenLastCalledWith(ID);
  });

  it("tells who waits when Similar fails or is turned down, and keeps the failure on screen", () => {
    const { toast, notice } = setup();
    const ended = vi.fn(() => notice.waitForGroups(null));
    notice.onEnd(ended);
    notice.waitForGroups(vi.fn());
    notice.reading(1, 10);
    notice.readingFailed(new Error("out of memory"));
    expect(ended).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.dismiss).not.toHaveBeenCalled();
    notice.begin();
    notice.failed(new SimilarDeclinedError());
    expect(ended).toHaveBeenCalledTimes(2);
  });
});
