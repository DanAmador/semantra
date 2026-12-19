// packages/obsidian-plugin/src/host/similarFiles.ts
import {
  AssetUnavailableError,
  SimilarDeclinedError,
} from "../../../web/src/entities/query/lib/importedConnector/hostEmbed";

/**
 * Similar in the public edition (tickets 037, 294). The store's release carries `main.js`, `manifest.json`
 * and `styles.css` only. The embedding worker rides inside main.js (`bundled`), so no script is downloaded;
 * onnxruntime's WASM does not fit: the first time Similar needs it the plugin asks once, fetches it, checks
 * it against the hash this build was made with, and keeps it. The model is fetched by the worker itself,
 * from Hugging Face, after that.
 *
 * Pure: the store, the network, the hash, the question and the saved answer are handed in, so the
 * whole flow is tested without Obsidian. `similarPrompt.ts` and `similarStore.ts` are the real ones.
 */

/** One file to fetch, as this build pins it: where it is, how big, and its SHA-256 in hex. */
export interface SimilarFile {
  url: string;
  sha256: string;
  bytes: number;
}

/** The files by the names the app asks for (`HOST_EMBED_FILES`). */
export type SimilarPins = Readonly<Record<string, SimilarFile>>;

/** "ask": not asked yet. "on": the person said yes. "off": the person said no (or turned it off). */
export type SimilarMode = "ask" | "on" | "off";

/** Where fetched files are kept, by the address they came from (so a new pin never reads an old file). */
export interface SimilarStore {
  has(url: string): Promise<boolean>;
  get(url: string): Promise<ArrayBuffer | null>;
  put(url: string, bytes: ArrayBuffer): Promise<void>;
  remove(url: string): Promise<void>;
  /** Forget every kept file whose address is not in `urls`: a plugin update that changed a pin leaves no stale copy. */
  prune(urls: readonly string[]): Promise<void>;
}

export type FetchedFile = Pick<Response, "ok" | "status" | "body" | "arrayBuffer">;

export interface SimilarDeps {
  pins: SimilarPins;
  /** Files main.js carries as text, by the names the app asks for: read at once, never fetched (ticket 294). */
  bundled?: Readonly<Record<string, string>>;
  store: SimilarStore;
  fetch: (url: string) => Promise<FetchedFile>;
  sha256: (bytes: ArrayBuffer) => Promise<string>;
  mode: { get(): SimilarMode; set(mode: SimilarMode): void };
  /** The one question (`similarPrompt.ts`): true to download. */
  ask: (about: { megabytes: number }) => Promise<boolean>;
}

type Progress = (loaded: number, total: number) => void;

export const SIMILAR_WORDS = {
  offline: "Similar could not download its runtime. Check the connection and try again.",
  status: (code: number) => `Similar could not download its runtime (the server answered ${code}). Try again later.`,
  mismatch: "Similar's download is not the file this version of Semantra expects, so it was not kept. Try again, or update Semantra.",
  tooBig: "Similar's download is larger than this version of Semantra expects, so it was stopped. Try again, or update Semantra.",
  notKept: "Similar downloaded its runtime but could not keep it. Try again.",
} as const;

const megabytes = (bytes: number): number => Math.max(1, Math.round(bytes / 1_000_000));

export const createSimilarFiles = (deps: SimilarDeps) => {
  const { pins, store } = deps;
  const urls = Object.values(pins).map((file) => file.url);
  const listeners = new Set<Progress>();
  let inflight: Promise<void> | null = null;

  /** The kept file, if it is whole and is the one pinned; a damaged or partial one is dropped. */
  const verified = async (file: SimilarFile): Promise<ArrayBuffer | null> => {
    const bytes = await store.get(file.url).catch(() => null);
    if (!bytes) return null;
    if (bytes.byteLength === file.bytes && (await deps.sha256(bytes)) === file.sha256) return bytes;
    await store.remove(file.url).catch(() => undefined);
    return null;
  };

  /** One file's bytes off the network, counted as they come, and checked against the pin before anything keeps them. */
  const download = async (file: SimilarFile, counted: (bytes: number) => void): Promise<ArrayBuffer> => {
    let response: FetchedFile;
    try {
      response = await deps.fetch(file.url);
    } catch (error) {
      console.warn("Semantra: Similar's download failed.", error);
      throw new AssetUnavailableError(SIMILAR_WORDS.offline);
    }
    if (!response.ok) throw new AssetUnavailableError(SIMILAR_WORDS.status(response.status));
    const whole = new Uint8Array(file.bytes);
    let at = 0;
    try {
      const reader = response.body?.getReader();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (at + value.byteLength > file.bytes) {
            await reader.cancel().catch(() => undefined);
            throw new AssetUnavailableError(SIMILAR_WORDS.tooBig);
          }
          whole.set(value, at);
          at += value.byteLength;
          counted(value.byteLength);
        }
      } else {
        const all = new Uint8Array(await response.arrayBuffer());
        if (all.byteLength > file.bytes) throw new AssetUnavailableError(SIMILAR_WORDS.tooBig);
        whole.set(all, 0);
        at = all.byteLength;
        counted(at);
      }
    } catch (error) {
      if (error instanceof AssetUnavailableError) throw error;
      console.warn("Semantra: Similar's download was cut off.", error);
      throw new AssetUnavailableError(SIMILAR_WORDS.offline);
    }
    if (at !== file.bytes || (await deps.sha256(whole.buffer)) !== file.sha256) throw new AssetUnavailableError(SIMILAR_WORDS.mismatch);
    return whole.buffer;
  };

  /** Every pinned file that is not kept whole, fetched in order, one progress count over all of them. */
  const fetchMissing = async (): Promise<void> => {
    const missing: SimilarFile[] = [];
    for (const file of Object.values(pins)) if (!(await verified(file))) missing.push(file);
    if (missing.length === 0) return;
    const total = missing.reduce((sum, file) => sum + file.bytes, 0);
    let loaded = 0;
    const tell = () => {
      for (const listener of [...listeners]) listener(loaded, total);
    };
    tell();
    for (const file of missing) {
      const bytes = await download(file, (count) => {
        loaded += count;
        tell();
      });
      try {
        await store.put(file.url, bytes);
      } catch (error) {
        console.warn("Semantra: Similar could not keep a downloaded file.", error);
        throw new AssetUnavailableError(SIMILAR_WORDS.notKept);
      }
    }
    await store.prune(urls).catch(() => undefined);
  };

  const run = async (): Promise<void> => {
    const mode = deps.mode.get();
    if (mode === "off") throw new SimilarDeclinedError();
    if (mode === "ask") {
      // Asked only when there is something to download; a vault that already has the files is not asked.
      const have = await Promise.all(Object.values(pins).map((file) => verified(file)));
      if (have.every(Boolean)) {
        deps.mode.set("on");
        return;
      }
      const wanted = Object.values(pins).reduce((sum, file) => sum + file.bytes, 0);
      if (!(await deps.ask({ megabytes: megabytes(wanted) }))) {
        deps.mode.set("off");
        throw new SimilarDeclinedError();
      }
      deps.mode.set("on");
    }
    await fetchMissing();
  };

  /** Everyone who needs the files at once shares one question and one download. */
  const acquire = (onProgress?: Progress): Promise<void> => {
    if (onProgress) listeners.add(onProgress);
    if (!inflight) {
      const running = run().finally(() => {
        if (inflight === running) inflight = null;
        listeners.clear();
      });
      inflight = running;
    }
    return inflight;
  };

  return {
    /** `HostPort.readAsset`: a kept file at once; otherwise the question (once), then the download. */
    readAsset: async (name: string, onProgress?: Progress): Promise<ArrayBuffer> => {
      const inside = deps.bundled && Object.hasOwn(deps.bundled, name) ? deps.bundled[name] : undefined;
      const file = Object.hasOwn(pins, name) ? pins[name] : null;
      if (!file && inside === undefined) throw new Error(`"${name}" is not a file name.`);
      if (deps.mode.get() === "off") throw new SimilarDeclinedError();
      if (inside !== undefined) return new TextEncoder().encode(inside).buffer;
      if (!file) throw new Error(`"${name}" is not a file name.`);
      const kept = await verified(file);
      if (kept) return kept;
      await acquire(onProgress);
      const fetched = await verified(file);
      if (!fetched) throw new AssetUnavailableError(SIMILAR_WORDS.notKept);
      return fetched;
    },
    /** The person turned Similar on (settings): no question, the files are fetched now. */
    turnOn: async (onProgress?: Progress): Promise<void> => {
      deps.mode.set("on");
      await acquire(onProgress);
    },
    /** Similar stops being offered; what was downloaded stays. */
    turnOff: (): void => deps.mode.set("off"),
    /** The downloaded files go; the next use asks again (unless Similar was turned off). */
    remove: async (): Promise<void> => {
      for (const url of urls) await store.remove(url).catch(() => undefined);
      if (deps.mode.get() === "on") deps.mode.set("ask");
    },
    /** For the settings tab: what is chosen, and whether every file is kept. */
    status: async (): Promise<{ mode: SimilarMode; kept: boolean; megabytes: number }> => {
      const kept = (await Promise.all(urls.map((url) => store.has(url).catch(() => false)))).every(Boolean);
      return { mode: deps.mode.get(), kept, megabytes: megabytes(Object.values(pins).reduce((sum, file) => sum + file.bytes, 0)) };
    },
  };
};

export type SimilarFiles = ReturnType<typeof createSimilarFiles>;

/** SHA-256 of some bytes, in hex: Web Crypto, which Obsidian's window has. */
export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
};
