import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import type { Plugin } from "vite";

const LIBRARY = "@huggingface/transformers";
const ENTRY = "\0semantra-text-embedding";
const EMPTY = "\0semantra-empty";
/** What the library imports for Node only. Its own browser build leaves these empty too. */
const NODE_ONLY = /^(?:node:(?:fs|path|url|module|stream|stream\/promises)|sharp)$/;

/** Files of the library's source, replaced: the plugin runs one text model (`EMBED_MODEL`, a BERT) and nothing else. */
const REPLACED: Readonly<Record<string, string>> = {
  "backends/onnx-node.js": "export default {};",
  "models/models.js": 'export { PreTrainedModel } from "./modeling_utils.js"; export { BertModel } from "./bert/modeling_bert.js";',
  "models/registry.js": `
    import { MODEL_CLASS_TO_NAME_MAPPING, MODEL_NAME_TO_CLASS_MAPPING, MODEL_TYPE_MAPPING, MODEL_TYPES, PreTrainedModel, registerTaskMappings } from "./modeling_utils.js";
    import { BertModel } from "./bert/modeling_bert.js";
    for (const [name, model] of [["BertModel", BertModel], ["PreTrainedModel", PreTrainedModel]]) {
      MODEL_TYPE_MAPPING.set(name, MODEL_TYPES.EncoderOnly);
      MODEL_CLASS_TO_NAME_MAPPING.set(model, name);
      MODEL_NAME_TO_CLASS_MAPPING.set(name, model);
    }
    export const MODEL_CLASS_TYPE_MAPPING = [[new Map([["bert", "BertModel"]]), MODEL_TYPES.EncoderOnly]];
    export const CUSTOM_ARCHITECTURES = new Set();
    export const MODEL_MAPPINGS = {};
    registerTaskMappings(MODEL_MAPPINGS);`,
  "models/tokenizers.js": 'export { BertTokenizer } from "./bert/tokenization_bert.js";',
  // Pictures and sound: a text model has no processor.
  "models/image_processors.js": "export {};",
  "models/feature_extractors.js": "export {};",
  "models/processors.js": "export {};",
};

/** The pipelines file, with every task's class but this one's left undefined. */
const PIPELINES = "pipelines/index.js";
const onlyFeatureExtraction = (code: string): string =>
  code.replace(/^import \{ (\w+) \} from '\.\/([\w-]+)\.js';$/gm, (line, name: string, file: string) =>
    file === "feature-extraction" ? line : `const ${name} = undefined;`,
  );

/**
 * Similar's Worker with the part of transformers.js that embeds text, and no more (store-review 348). The
 * library's browser build is one finished file with every task and some 200 model families in it (450 kB), and
 * the Worker rides inside main.js. Here the same version is built from the source its package ships: the
 * tokenizer, the session and the pooling are the library's own code, untouched, so the vectors come out the
 * same to the bit as the command line's, which runs the finished file.
 */
export const textEmbeddingOnly = (): Plugin => {
  const source = join(dirname(createRequire(import.meta.url).resolve(LIBRARY)), "..", "src").replaceAll("\\", "/");
  const left = new Set([...Object.keys(REPLACED), PIPELINES, "@huggingface/jinja"]);
  return {
    name: "semantra-text-embedding-only",
    enforce: "pre",
    resolveId(id) {
      if (id === LIBRARY) return ENTRY;
      if (NODE_ONLY.test(id)) return EMPTY;
      // Chat templates: nothing here chats.
      if (id === "@huggingface/jinja") return `${EMPTY}-jinja`;
      return null;
    },
    load(id) {
      if (id === ENTRY) return `export { env } from "${source}/env.js"; export { pipeline } from "${source}/pipelines.js";`;
      if (id === EMPTY) return "export default {}; export const createRequire = undefined, Readable = undefined, pipeline = undefined;";
      if (id === `${EMPTY}-jinja`) {
        left.delete("@huggingface/jinja");
        return "export class Template {}";
      }
      const file = id.startsWith(`${source}/`) ? id.slice(source.length + 1) : "";
      if (!(file in REPLACED)) return null;
      left.delete(file);
      return REPLACED[file];
    },
    transform(code, id) {
      if (id !== `${source}/${PIPELINES}`) return null;
      left.delete(PIPELINES);
      return { code: onlyFeatureExtraction(code), map: null };
    },
    buildEnd(error) {
      // A new version of the library that moves a file must not bring the rest back unseen.
      if (!error && left.size > 0) this.error(`transformers.js no longer has ${[...left].join(", ")}: update scripts/textEmbeddingOnly.ts.`);
    },
  };
};
