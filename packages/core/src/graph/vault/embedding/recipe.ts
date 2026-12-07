import { fnv1a64 } from "./passages";

/**
 * Everything that decides what a vector IS, in one object: the model and the commit of its files, the
 * quantisation, the runtime that evaluates it, and how a note is cut and what text is cut (CONTEXT.md:
 * Vector index). The vector index is one file per recipe (`vectors-<id>.json`), so a plugin and a CLI
 * built from different recipes use different files and never read each other's vectors, which is how
 * "refuse vectors from another runtime" holds by construction (ticket 024: native onnxruntime-node
 * vectors are only 0.99 cosine to the WASM ones).
 *
 * The keys are in this order and `recipeId` hashes them in it. Change any value and the id changes,
 * which costs every writer one embedding pass and nothing else.
 */
export interface EmbedRecipe {
  model: string;
  /** The commit of the model's Hugging Face repo the files are read at, 40 hex digits. Never `main`. */
  revision: string;
  dtype: string;
  /**
   * Every version that moves a vector: transformers.js, `@huggingface/tokenizers`, onnxruntime-web, the
   * first 12 hex digits of the asyncify WASM's SHA-256 (the file `packages/web/similarFiles.json` pins),
   * and the thread count. A guard test in the web package fails when an installed version drifts from it.
   */
  runtime: string;
  /** 1 is `passagesOf` at 200 words. */
  chunker: number;
  /**
   * The embeddable text of `embeddableText`: the label, a blank line, the body without code. 1 labelled a
   * note without a `# ` heading by its frontmatter `title` as written, quotes included. 2 reads that title
   * as YAML (`unquoteScalar`), as Obsidian does, a trailing `# comment` gone with the quotes: only a note labelled by a quoted title, or one with an inline comment, has another digest.
   */
  text: number;
  digest: "fnv1a64";
  dims: number;
}

/**
 * The recipe's model, apart from its runtime: the facts the app's own code asks the Worker for (which model, at which
 * commit, quantised how) and the vector's length. The app bundle must not carry onnxruntime's name, which `runtime` has
 * (`check:plugin-app` fails when it does), so app code reads THIS object and only the CLI, the plugin's index file and
 * the guards read {@link EMBED_RECIPE}. The recipe below repeats these four values as literals, with a pure annotation,
 * so that a bundle which never reads it drops it whole (a bundler keeps every property of an object it keeps, and a
 * `freeze` of values read from another object is not known to be pure). A test holds the two equal.
 */
export const EMBED_MODEL = /* @__PURE__ */ Object.freeze({
  model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
  revision: "2c4055b12046f11709e9df2c122e59ffbdc2f900",
  dtype: "q8",
  dims: 384,
});

export const EMBED_RECIPE: Readonly<EmbedRecipe> = /* @__PURE__ */ Object.freeze({
  model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
  revision: "2c4055b12046f11709e9df2c122e59ffbdc2f900",
  dtype: "q8",
  runtime:
    "transformers.js@4.3.1+tokenizers@0.2.0+onnxruntime-web@1.31.0-dev.20260914-8d85527a0/asyncify-wasm@49871f5a4409/1-thread",
  chunker: 1,
  text: 3,
  digest: "fnv1a64" as const,
  dims: 384,
});

const KEYS = ["model", "revision", "dtype", "runtime", "chunker", "text", "digest", "dims"] as const;

/** The recipe's id: the first 8 hex digits of `fnv1a64` over its JSON, keys in the order above. */
export const recipeId = (recipe: Readonly<EmbedRecipe> = EMBED_RECIPE): string =>
  fnv1a64(JSON.stringify(Object.fromEntries(KEYS.map((key) => [key, recipe[key]])))).slice(0, 8);

/** Whether a recipe read from a file's header is this one. Extra fields in the header do not count. */
export const sameRecipe = (header: unknown, recipe: Readonly<EmbedRecipe> = EMBED_RECIPE): boolean =>
  typeof header === "object" && header !== null && KEYS.every((key) => (header as Record<string, unknown>)[key] === recipe[key]);
