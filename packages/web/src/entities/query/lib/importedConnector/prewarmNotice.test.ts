import { afterEach, describe, expect, it, vi } from "vitest";

import type { ImportedDataset } from "./datasetGraph";
import type { ImportedDatasetId } from "./identity";

const toast = vi.hoisted(() => ({ loading: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const library = vi.hoisted(() => ({ pipeline: vi.fn() }));
vi.mock("@huggingface/transformers", () => ({ env: {}, pipeline: library.pipeline }));

const embedding = {
  model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
  dtype: "q8",
  dims: 1,
  encoding: "int8-base64",
  vectors: { "term:a": btoa(String.fromCharCode(127)) },
};
const dataset = { id: "imported-mini-abc" as ImportedDatasetId, files: [{ name: "m.json", json: { embedding } }] } as unknown as ImportedDataset;

describe("a model prewarm that fails (Task 15)", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("is said on the Similar notice, once, with its reason, and is not swallowed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    library.pipeline.mockRejectedValue(new Error("Unsupported model type: bert"));
    const { prewarmMeaning } = await import("./meaning");
    prewarmMeaning(dataset);
    prewarmMeaning(dataset);
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(toast.loading).toHaveBeenCalledWith("Similar is starting.", expect.anything());
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "Unsupported model type: bert. Details in the developer console.",
      expect.objectContaining({ id: "semantra-similar", duration: Infinity }),
    );
  });

  it("is a notice and then nothing when the model loads from the cache", async () => {
    library.pipeline.mockResolvedValue(async () => ({ data: new Float32Array([1]) }));
    const { prewarmMeaning } = await import("./meaning");
    prewarmMeaning(dataset);
    await vi.waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("semantra-similar"));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
