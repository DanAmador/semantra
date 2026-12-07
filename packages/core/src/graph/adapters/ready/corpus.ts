import type { ReadyMapping } from "../readyMappings";

/**
 * The Corpus Connector's Ready mapping. `vrt_to_corpus.py` (web `scripts/corpus/`) turns a CWB
 * corpus, the `.vrt` files behind a CQPweb install, into one file: the corpus's Texts, its
 * annotated Terms, the People who spoke or wrote the Texts, their Parties and the Sources the Texts
 * come from. A Source contains its Texts, so the Dataset has a Hierarchy.
 *
 * The file's `corpus` key names the corpus and, once `embed_corpus.py` has run, carries a vector
 * for each node (`CorpusEmbedding`): what the Dataset knows of meaning, so it offers Similar. The
 * Mapping never reads it; the Corpus embedding module in the web does.
 *
 * Its nodes name their kind `kind` and their group `group`, not Graphify's `file_type` and
 * `community`, so neither Ready mapping fits the other's files.
 */

/** A vector per node id: the mean of the passages it owns, normalised, int8 per dimension, base64. */
export interface CorpusEmbedding {
  model: string;
  dtype: string;
  dims: number;
  encoding: "int8-base64";
  vectors: Record<string, string>;
  /**
   * A vault's: each note's text digest (`noteDigest`), by the same id as `vectors`, so a reader that holds the
   * texts finds what it knows of them (the Scene's term docs, ticket 054). Hashes only, never prose: a Save
   * uploads this. Absent from a Corpus file.
   */
  digests?: Record<string, string>;
}

/** The file's `corpus` key. */
export interface CorpusHeader {
  name: string;
  format: "vrt";
  texts: number;
  passages: number;
  filters?: Record<string, unknown>;
  embedding?: CorpusEmbedding;
}

export const CORPUS_READY_MAPPING: ReadyMapping = {
  id: "corpus",
  name: "Corpus",
  shape: [{ keys: ["corpus", "nodes", "links"], fields: { nodes: ["kind", "group"], links: ["relation"] } }],
  mapping: {
    version: 2,
    fileCount: 1,
    kinds: [],
    relations: [],
    containment: [],
    fields: {
      format: "node-link",
      id: "id",
      kind: "kind",
      label: "label",
      assembly: null,
      position: null,
      cluster: "group",
      clusterName: null,
      edgeKind: "relation",
      edgeId: null,
      confidence: null,
      sourceLocation: null,
    },
    readings: {
      kinds: [
        {
          kind: "Text",
          roles: {
            id: "hide",
            kind: "hide",
            label: "name",
            group: "group",
            excerpt: "description",
            url: "reference",
            cwb_id: "keep",
          },
        },
        { kind: "Term", roles: { id: "hide", kind: "hide", label: "name", group: "group" } },
        { kind: "Person", roles: { id: "hide", kind: "hide", label: "name", group: "group" } },
        { kind: "Party", roles: { id: "hide", kind: "hide", label: "name", group: "group" } },
        { kind: "Source", roles: { id: "hide", kind: "hide", label: "name", group: "group" } },
      ],
      // Only a Source contains: a Person's Texts and Party would read as containment too, by
      // their shape, and give a Text two parents.
      relations: [
        { relation: "contains", meaning: "containment" },
        { relation: "spoke", meaning: "dependency" },
        { relation: "wrote", meaning: "dependency" },
        { relation: "member of", meaning: "dependency" },
        { relation: "mentions", meaning: "dependency" },
        { relation: "co-occurs with", meaning: "similarity" },
      ],
      linkDirection: "meaningful",
      hiddenLinkFields: ["relation"],
    },
  },
  // The Blueprint of a small corpus (`test/fixtures/corpus-mini.json`: one PRIF report, three
  // Bundestag speeches) read with the Mapping above, in summary (#193).
  summary: {
    kinds: [{ name: "Party" }, { name: "Person" }, { name: "Source" }, { name: "Term" }, { name: "Text" }],
    relations: [
      { name: "co-occurs with", character: "similarity", pairs: [{ from: "Term", to: "Term" }] },
      { name: "contains", character: "containment", parentEnd: "source", pairs: [{ from: "Source", to: "Text" }] },
      { name: "member of", character: "dependency", pairs: [{ from: "Person", to: "Party" }] },
      { name: "mentions", character: "dependency", pairs: [{ from: "Text", to: "Term" }] },
      { name: "spoke", character: "dependency", pairs: [{ from: "Person", to: "Text" }] },
      { name: "wrote", character: "dependency", pairs: [{ from: "Person", to: "Text" }] },
    ],
  },
};
