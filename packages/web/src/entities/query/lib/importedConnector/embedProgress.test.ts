import { describe, expect, it } from "vitest";

import { createProgressReporter, type EmbedProgress } from "./embedProgress";

const MB = 1_000_000;
const file = (name: string, loaded: number, total: number) => ({ status: "progress", name: "m", file: name, loaded, total, progress: (loaded / total) * 100 });

const harness = () => {
  let clock = 0;
  const posted: EmbedProgress[] = [];
  const report = createProgressReporter((progress) => posted.push(progress), () => clock);
  return { report, posted, at: (ms: number) => (clock = ms) };
};

describe("createProgressReporter", () => {
  it("says nothing for a model that loads from the cache in under a second", () => {
    const { report, posted, at } = harness();
    at(0);
    report(file("model.onnx", 10 * MB, 118 * MB));
    at(400);
    report(file("model.onnx", 118 * MB, 118 * MB));
    expect(posted).toEqual([]);
  });

  it("reports bytes summed over the files once a load is still going after a second", () => {
    const { report, posted, at } = harness();
    at(0);
    report(file("tokenizer.json", 1 * MB, 17 * MB));
    at(1200);
    report(file("model.onnx", 30 * MB, 118 * MB));
    expect(posted).toEqual([{ kind: "download", loaded: 31 * MB, total: 135 * MB }]);
  });

  it("coalesces: at most one update every quarter second, and ignores events that are not byte progress", () => {
    const { report, posted, at } = harness();
    at(0);
    report(file("model.onnx", 1 * MB, 118 * MB));
    report({ status: "initiate", file: "model.onnx" });
    report({ status: "progress_total", loaded: 5, total: 10 });
    for (let t = 1000; t < 2000; t += 10) {
      at(t);
      report(file("model.onnx", t * 10_000, 118 * MB));
    }
    // 1000 ms to 1990 ms at one update per 250 ms.
    expect(posted).toHaveLength(4);
    expect(posted.every((progress) => progress.kind === "download")).toBe(true);
  });

  it("does not post a finished download", () => {
    const { report, posted, at } = harness();
    at(0);
    report(file("model.onnx", 1 * MB, 118 * MB));
    at(3000);
    report(file("model.onnx", 118 * MB, 118 * MB));
    expect(posted).toEqual([]);
  });
});
