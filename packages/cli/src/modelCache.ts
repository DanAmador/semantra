import { randomBytes } from "node:crypto";
import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

/**
 * Where the model lives on this machine. transformers.js's browser build has no file cache (no Cache
 * API in Node), so without one it would download the 135 MB model on every run. `hubFileCache` is a
 * small file-backed stand-in for the Cache API that the library's `env.customCache` accepts: files
 * under `<cache>/models/<repo>/<revision>/<file>`, keyed by the Hub address the library asks for, which
 * names the pinned commit (`embedTasks.ts`).
 */

/** `$XDG_CACHE_HOME/semantra`, else `~/.cache/semantra`. Nothing is hardcoded to a person's folder. */
export const cacheRoot = (env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string => {
  const xdg = env.XDG_CACHE_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".cache"), "semantra");
};

/** What the library asks of a custom cache: the parts of the Cache API it calls. */
export interface FileCache {
  match(request: string | { url: string }): Promise<Response | undefined>;
  put(request: string | { url: string }, response: Response, progress?: (data: { progress: number; loaded: number; total: number }) => void): Promise<void>;
}

const HUB_ADDRESS = /^https?:\/\/[^/]+\/(.+?)\/resolve\/([^/]+)\/(.+)$/;

/** The file a Hub address names, or `null` for any other address (a local path the library also tries). */
export const fileFor = (root: string, request: string | { url: string }): string | null => {
  const address = typeof request === "string" ? request : request.url;
  const match = HUB_ADDRESS.exec(address);
  if (!match) return null;
  const parts = [...match[1]!.split("/"), match[2]!, ...match[3]!.split("/")];
  // The address comes from the library, but a path that leaves the cache folder is never followed.
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\") || part.includes("\0"))) return null;
  const file = join(root, "models", ...parts);
  return file.startsWith(join(root, "models") + sep) ? file : null;
};

export const hubFileCache = (root: string): FileCache => ({
  match: async (request) => {
    const file = fileFor(root, request);
    if (!file) return undefined;
    try {
      const bytes = await fsp.readFile(file);
      return new Response(bytes, { headers: { "content-length": String(bytes.byteLength) } });
    } catch {
      return undefined;
    }
  },
  put: async (request, response, progress) => {
    const file = fileFor(root, request);
    if (!file) return;
    const total = Number(response.headers.get("content-length")) || 0;
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        progress?.({ progress: total ? (loaded / total) * 100 : 0, loaded, total: total || loaded });
      }
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      chunks.push(bytes);
      loaded = bytes.byteLength;
    }
    // Written beside the file and renamed in, so a download that stops half way leaves no half file to be read.
    await fsp.mkdir(dirname(file), { recursive: true });
    // No `process` here: the embed worker hides it from the model library (`hideProcess.ts`).
    const part = `${file}.${randomBytes(4).toString("hex")}.part`;
    await fsp.writeFile(part, Buffer.concat(chunks));
    await fsp.rename(part, file);
  },
});

/** The files a feature-extraction pipeline loads for this model. */
const MODEL_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];

/** Whether the model's files are all in the cache already: if not, the first load downloads them, and only one worker should. */
export const modelIsCached = async (root: string, model: string, revision: string): Promise<boolean> => {
  for (const name of MODEL_FILES) {
    const file = fileFor(root, `https://huggingface.co/${model}/resolve/${revision}/${name}`);
    if (!file || !(await fsp.stat(file).then((stat) => stat.isFile(), () => false))) return false;
  }
  return true;
};

/** Points the library at the file cache. */
export const useFileCache = (env: { useBrowserCache: boolean; useCustomCache: boolean; customCache: unknown }, root: string): void => {
  env.useBrowserCache = false;
  env.useCustomCache = true;
  env.customCache = hubFileCache(resolve(root));
};
