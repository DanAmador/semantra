/**
 * Embedding text with the model a Corpus file names (`meaning.ts`): loading the model (about
 * 120 MB the first time, kept in the browser's cache after) and running it are the heavy part of
 * Similar. They run here, on the embed Worker when the browser has one (`embed.worker.ts`, run
 * through `embedRunner.ts`), so the page keeps answering meanwhile.
 * Nothing in this module may touch a store, the DOM or React: the Worker imports it.
 */

import { createProgressReporter, type EmbedProgress } from "./embedProgress";

type Library = Pick<typeof import("@huggingface/transformers"), "env" | "pipeline">;
type Extract = (text: string) => Promise<Float32Array>;

export interface EmbedModel {
  model: string;
  dtype: string;
  /**
   * The commit of the model's Hugging Face repo to read the files at (the vector index's recipe pins one,
   * so an upstream change cannot put different vectors under one recipe id). Absent reads `main`.
   */
  revision?: string;
}

/**
 * The tasks, with the library from `library`: the Worker bundles it (a Worker built as one file
 * cannot load a part later), and the page imports it only when it must embed with no Worker, so
 * nobody who never searches a Corpus loads it. `report` hears how a model load is going (the Worker
 * posts it to the page, `embedNotice.ts` shows it); it never sees a note's text.
 */
export const embedTasksWith = (library: () => Promise<Library>, report: (progress: EmbedProgress) => void = () => {}) => {
  const extractors = new Map<string, Promise<Extract>>();

  const extractorFor = ({ model, dtype, revision }: EmbedModel): Promise<Extract> => {
    const key = `${model}|${dtype}|${revision ?? ""}`;
    let extractor = extractors.get(key);
    if (!extractor) {
      extractor = (async () => {
        const { env, pipeline } = await library();
        env.allowLocalModels = false;
        // `pipeline` takes `revision` for the files it loads, but transformers.js 4.3.1 first asks for a
        // model's file list (its config and tokenizer) without one, so those requests name `main`: a cache
        // that holds the pinned files would miss them, and a machine that is offline could not start.
        // Naming the commit in the address template sends every request to the same place.
        if (revision) env.remotePathTemplate = `{model}/resolve/${encodeURIComponent(revision)}/`;
        report({ kind: "loading", model, dtype });
        const began = Date.now();
        const extract = await pipeline("feature-extraction", model, {
          dtype: dtype as "q8",
          ...(revision ? { revision } : {}),
          progress_callback: createProgressReporter(report),
        });
        report({ kind: "ready", ms: Date.now() - began });
        return async (text: string) => {
          const output = await extract(text, { pooling: "mean", normalize: true });
          return output.data as Float32Array;
        };
      })();
      // A failed load is tried again on the next call, not remembered.
      extractor.catch(() => extractors.delete(key));
      extractors.set(key, extractor);
    }
    return extractor;
  };

  return {
    /** Loads the model, so the first search does not wait for it. */
    load: async (input: EmbedModel): Promise<true> => {
      await extractorFor(input);
      return true;
    },
    /** The text's vector: mean-pooled over its tokens, normalised. */
    embed: async (input: EmbedModel & { text: string }): Promise<Float32Array> => (await extractorFor(input))(input.text),
  };
};
