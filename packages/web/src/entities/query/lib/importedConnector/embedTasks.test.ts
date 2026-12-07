import { describe, expect, it, vi } from "vitest";

import type { EmbedProgress } from "./embedProgress";
import { embedTasksWith } from "./embedTasks";

const MODEL = { model: "Xenova/m", dtype: "q8" };

const library = (pipeline: (...args: unknown[]) => unknown) =>
  (async () => ({ env: {}, pipeline })) as unknown as Parameters<typeof embedTasksWith>[0];

describe("embedTasksWith progress", () => {
  it("reports the load start and its end, once, and passes the library a progress callback", async () => {
    const reports: EmbedProgress[] = [];
    const pipeline = vi.fn(async () => async () => ({ data: new Float32Array([1]) }));
    const tasks = embedTasksWith(library(pipeline), (progress) => reports.push(progress));
    await tasks.load(MODEL);
    await tasks.embed({ ...MODEL, text: "secret" });
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(pipeline).toHaveBeenCalledWith("feature-extraction", "Xenova/m", { dtype: "q8", progress_callback: expect.any(Function) });
    expect(reports.map((progress) => progress.kind)).toEqual(["loading", "ready"]);
    expect(reports[0]).toEqual({ kind: "loading", model: "Xenova/m", dtype: "q8" });
    expect(JSON.stringify(reports)).not.toContain("secret");
  });

  it("reports the loading of a model that then fails, and the failure still reaches the caller", async () => {
    const reports: EmbedProgress[] = [];
    const tasks = embedTasksWith(
      library(async () => {
        throw new Error("Unsupported model type: bert");
      }),
      (progress) => reports.push(progress),
    );
    await expect(tasks.load(MODEL)).rejects.toThrow("Unsupported model type");
    expect(reports.map((progress) => progress.kind)).toEqual(["loading"]);
  });

  it("works with no listener", async () => {
    const tasks = embedTasksWith(library(async () => async () => ({ data: new Float32Array([1]) })));
    await expect(tasks.load(MODEL)).resolves.toBe(true);
  });
});

describe("embedTasksWith revision", () => {
  const PINNED = "2c4055b12046f11709e9df2c122e59ffbdc2f900";

  it("passes the pinned commit to the pipeline and names it in the address every request is built from", async () => {
    const pipeline = vi.fn(async () => async () => ({ data: new Float32Array([1]) }));
    const env: Record<string, unknown> = { remotePathTemplate: "{model}/resolve/{revision}/" };
    const tasks = embedTasksWith((async () => ({ env, pipeline })) as unknown as Parameters<typeof embedTasksWith>[0]);
    await tasks.load({ ...MODEL, revision: PINNED });
    expect(pipeline).toHaveBeenCalledWith("feature-extraction", "Xenova/m", { dtype: "q8", revision: PINNED, progress_callback: expect.any(Function) });
    // transformers.js 4.3.1 lists a model's files without the revision, so its address must carry the commit.
    expect(env.remotePathTemplate).toBe(`{model}/resolve/${PINNED}/`);
  });

  it("leaves the address and the options alone when no commit is named", async () => {
    const pipeline = vi.fn(async () => async () => ({ data: new Float32Array([1]) }));
    const env: Record<string, unknown> = { remotePathTemplate: "{model}/resolve/{revision}/" };
    await embedTasksWith((async () => ({ env, pipeline })) as unknown as Parameters<typeof embedTasksWith>[0]).load(MODEL);
    expect(pipeline).toHaveBeenCalledWith("feature-extraction", "Xenova/m", { dtype: "q8", progress_callback: expect.any(Function) });
    expect(env.remotePathTemplate).toBe("{model}/resolve/{revision}/");
  });

  it("loads one pipeline per commit, and shares it between callers that name the same one", async () => {
    const pipeline = vi.fn(async () => async () => ({ data: new Float32Array([1]) }));
    const tasks = embedTasksWith(library(pipeline));
    await Promise.all([tasks.load({ ...MODEL, revision: PINNED }), tasks.embed({ ...MODEL, revision: PINNED, text: "a" })]);
    expect(pipeline).toHaveBeenCalledTimes(1);
    await tasks.load(MODEL);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});
