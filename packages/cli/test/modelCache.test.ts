import { promises as fsp } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { cacheRoot, fileFor, hubFileCache, modelIsCached } from "../src/modelCache";

import { cleanUp, tempDir } from "./helpers";

afterEach(cleanUp);

const REV = "2c4055b12046f11709e9df2c122e59ffbdc2f900";
const ADDRESS = (file: string) => `https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/${REV}/${file}`;

describe("cacheRoot", () => {
  it("is semantra under XDG_CACHE_HOME when that is set to an absolute folder", () => {
    expect(cacheRoot({ XDG_CACHE_HOME: "/x/cache" }, "/home/p")).toBe(join("/x/cache", "semantra"));
  });

  it("is ~/.cache/semantra otherwise, and ignores a relative XDG_CACHE_HOME", () => {
    expect(cacheRoot({}, "/home/p")).toBe(join("/home/p", ".cache", "semantra"));
    expect(cacheRoot({ XDG_CACHE_HOME: "" }, "/home/p")).toBe(join("/home/p", ".cache", "semantra"));
    expect(cacheRoot({ XDG_CACHE_HOME: "relative/dir" }, "/home/p")).toBe(join("/home/p", ".cache", "semantra"));
  });
});

describe("fileFor", () => {
  it("lays a Hub address out as models/<repo>/<revision>/<file>", () => {
    expect(fileFor("/c", ADDRESS("onnx/model_quantized.onnx"))).toBe(
      join("/c", "models", "Xenova", "paraphrase-multilingual-MiniLM-L12-v2", REV, "onnx", "model_quantized.onnx"),
    );
    expect(fileFor("/c", { url: ADDRESS("config.json") })).toContain("config.json");
  });

  it("knows no other address, and never one that leaves the folder", () => {
    expect(fileFor("/c", "/models/Xenova/x/config.json")).toBeNull();
    expect(fileFor("/c", "https://huggingface.co/a/b/resolve/main/../../../etc/passwd")).toBeNull();
    expect(fileFor("/c", "https://huggingface.co/a/b/resolve/main/x\\y")).toBeNull();
  });
});

describe("hubFileCache", () => {
  it("answers nothing for a file it does not hold, then holds what is put, with its size", async () => {
    const root = await tempDir();
    const cache = hubFileCache(root);
    expect(await cache.match(ADDRESS("config.json"))).toBeUndefined();
    await cache.put(ADDRESS("config.json"), new Response("{\"a\":1}"));
    const found = await cache.match(ADDRESS("config.json"));
    expect(await found?.text()).toBe("{\"a\":1}");
    expect(found?.headers.get("content-length")).toBe("7");
  });

  it("reports progress while it reads a download, and leaves no half file", async () => {
    const root = await tempDir();
    const chunks = [new Uint8Array(40), new Uint8Array(60)];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const progress: number[] = [];
    await hubFileCache(root).put(ADDRESS("onnx/model_quantized.onnx"), new Response(body, { headers: { "content-length": "100" } }), (data) => progress.push(data.loaded));
    expect(progress).toEqual([40, 100]);
    const folder = join(root, "models", "Xenova", "paraphrase-multilingual-MiniLM-L12-v2", REV, "onnx");
    expect(await fsp.readdir(folder)).toEqual(["model_quantized.onnx"]);
  });

  it("says whether the model's files are all there", async () => {
    const root = await tempDir();
    const cache = hubFileCache(root);
    expect(await modelIsCached(root, "Xenova/paraphrase-multilingual-MiniLM-L12-v2", REV)).toBe(false);
    for (const file of ["config.json", "tokenizer.json", "tokenizer_config.json"]) await cache.put(ADDRESS(file), new Response("x"));
    expect(await modelIsCached(root, "Xenova/paraphrase-multilingual-MiniLM-L12-v2", REV)).toBe(false);
    await cache.put(ADDRESS("onnx/model_quantized.onnx"), new Response("x"));
    expect(await modelIsCached(root, "Xenova/paraphrase-multilingual-MiniLM-L12-v2", REV)).toBe(true);
  });
});
