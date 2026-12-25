import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { EMBED_RECIPE, encodeInt8, meanNormalised } from "@semantra/core";

import { EmbedPoolError, type Embedder } from "../src/embedPool";
import { realEnv, type IndexEnv } from "../src/indexFile";

/** The committed fixture vaults, copied into a temp folder so a run can write `.semantra/` into them. */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const made: string[] = [];

export const tempDir = async (): Promise<string> => {
  const dir = await fsp.mkdtemp(join(tmpdir(), "semantra-cli-test-"));
  made.push(dir);
  return dir;
};

export const cleanUp = async (): Promise<void> => {
  await Promise.all(made.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
};

/**
 * A copy of a fixture vault, with the `node_modules` folder git ignores made in place. `vault` is the one
 * search runs on; `graph` has links, embeds, nested tags and a ticket's blockers, for the graph verbs.
 */
export const fixtureVault = async (fixture: "vault" | "graph" = "vault"): Promise<string> => {
  const root = join(await tempDir(), "Vault");
  await fsp.cp(join(FIXTURES, fixture), root, { recursive: true });
  await write(root, "node_modules/pkg/readme.md", "# Package\n\nNot a note.\n");
  return root;
};

export const write = async (root: string, path: string, text: string): Promise<void> => {
  await fsp.mkdir(dirname(join(root, path)), { recursive: true });
  await fsp.writeFile(join(root, path), text);
};

export const exists = (path: string): Promise<boolean> => fsp.stat(path).then(() => true, () => false);

/** An index environment with no waiting, and a clock the test can move. */
export const testEnv = (overrides: Partial<IndexEnv> = {}): IndexEnv & { clock: { now: number } } => {
  const clock = { now: Date.now() };
  // A named host whose processes all "run", so only a marker's beat (not a real pid lookup) decides.
  return { ...realEnv(), host: "test-host", isAlive: () => true, now: () => clock.now, sleep: async (ms) => void (clock.now += ms), ...overrides, clock } as IndexEnv & { clock: { now: number } };
};

/** A word's slot in the vector: FNV-1a over its letters, mod the dimensions. */
const slot = (word: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < word.length; index += 1) hash = Math.imul(hash ^ word.charCodeAt(index), 16777619);
  return (hash >>> 0) % EMBED_RECIPE.dims;
};

/** A bag of words as a unit vector: texts that share words are close. Enough to rank a fixture vault without a model. */
const bagOfWords = (text: string): Float32Array => {
  const vector = new Float32Array(EMBED_RECIPE.dims);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) if (word.length > 2) vector[slot(word)]! += 1;
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
};

/** An int8 vector for tests that need an entry without an embedder. */
export const vectorOf = (text: string): string => encodeInt8(meanNormalised([bagOfWords(text)]));

export interface FakeOptions {
  /** Milliseconds each embed call takes. */
  delayMs?: number;
  failOn?: (text: string) => boolean;
  loadError?: Error;
  /** Milliseconds the model takes to load. */
  loadMs?: number;
  /** The model never finishes loading: `ready()` waits until the embedder is closed, as a real pool's would. */
  hangUntilClosed?: boolean;
  /** The pool's workers die after this many `embed` calls: later calls fail with the pool's own error, as a real pool's do. */
  dieAfter?: number;
}

/** The embedder a test hands in: no model, no workers, and a record of what it was asked for. */
export class FakeEmbedder implements Embedder {
  readonly texts: string[] = [];
  readyCalls = 0;
  closed = false;
  private embedCalls = 0;
  private wake: (() => void) | null = null;
  constructor(private readonly options: FakeOptions = {}) {}

  async ready(): Promise<void> {
    this.readyCalls += 1;
    if (this.options.hangUntilClosed && !this.closed) await new Promise<void>((done) => (this.wake = done));
    if (this.options.loadMs) await new Promise((done) => setTimeout(done, this.options.loadMs));
    if (this.closed) throw new Error("The embedder is closed.");
    if (this.options.loadError) throw this.options.loadError;
  }

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    if (this.closed) throw new Error("The embedder is closed.");
    this.embedCalls += 1;
    if (this.options.dieAfter !== undefined && this.embedCalls > this.options.dieAfter) throw new EmbedPoolError("An embedding worker stopped (exit 1).");
    return Promise.all(
      texts.map(async (text) => {
        this.texts.push(text);
        if (this.options.delayMs) await new Promise((done) => setTimeout(done, this.options.delayMs));
        if (this.closed) throw new Error("The embedder is closed.");
        if (this.options.failOn?.(text)) throw new Error("tokenizer exploded");
        return bagOfWords(text);
      }),
    );
  }

  async close(): Promise<void> {
    this.closed = true;
    this.wake?.();
  }
}

// A test that stops a run part way aborts from inside the embedder: a timer can fire before a slow run has got there.

/** Stops the run from its `call`th `embed`, with that call's texts in flight. */
export const stopOnEmbed = (fake: FakeEmbedder, controller: AbortController, call = 1): FakeEmbedder => {
  const embed = fake.embed.bind(fake);
  let calls = 0;
  fake.embed = (texts) => {
    const vectors = embed(texts);
    if ((calls += 1) === call) controller.abort();
    return vectors;
  };
  return fake;
};

/** Stops the run while the model loads. */
export const stopOnLoad = (fake: FakeEmbedder, controller: AbortController): FakeEmbedder => {
  const ready = fake.ready.bind(fake);
  fake.ready = () => {
    const loading = ready();
    controller.abort();
    return loading;
  };
  return fake;
};
