import { describe, expect, it } from "vitest";

import { configureRuntime, EMBED_THREADS } from "./embedRuntime";

const library = (wasm: Record<string, unknown> | undefined) => ({ env: { allowLocalModels: true, backends: { onnx: { wasm } } } });

describe("configureRuntime", () => {
  it("hands onnxruntime the WASM as bytes, names no CDN, runs one thread and keeps the library off local models", () => {
    const wasm: Record<string, unknown> = { wasmPaths: "https://cdn.example/", numThreads: 8 };
    const lib = library(wasm);
    const bytes = new Uint8Array([0, 97, 115, 109]);
    configureRuntime(lib, bytes);
    expect(wasm.wasmBinary).toBe(bytes);
    expect(wasm.wasmPaths).toEqual({});
    expect(wasm.numThreads).toBe(1);
    expect(EMBED_THREADS).toBe(1);
    expect(lib.env.allowLocalModels).toBe(false);
  });

  it("says so when this onnxruntime has no WASM backend", () => {
    expect(() => configureRuntime(library(undefined), new Uint8Array())).toThrow("no WASM backend");
  });
});
