import { bm25, LEAN_WIKIDATA_PROPERTY, termDoc, termIndex, type ImportanceRule, type RankGraph, type TermDoc, type TermIndex } from "@semantra/core";

import type { ImportedDataset } from "./datasetGraph";
import { termDocAt, termDocsRead } from "./termDocs";

import type { RankSource } from "@/entities/query/model/connector";

/** A Dataset as the ranking reads it: the whole file by node numbers, whatever part of it is drawn. */
const rankGraphOf = (dataset: ImportedDataset): RankGraph => {
  const { compact, fieldValues } = dataset.index;
  return {
    nodeCount: compact.nodeCount,
    id: (node) => compact.sceneId(node),
    indexOf: (id) => compact.indexOf(id),
    label: (node) => compact.label(node),
    kind: (node) => {
      const kind = compact.fieldValue(node, "kind");
      return typeof kind === "string" ? kind : null;
    },
    // A name no node carries is answered without making every node to look.
    property: (node, name) =>
      name === LEAN_WIKIDATA_PROPERTY || fieldValues.has(name) ? compact.fieldValue(node, name) : undefined,
    forEachLink: (node, way, visit) => {
      const links = way === "out" ? compact.graph.out : compact.graph.in;
      for (let slot = links.offsets[node]; slot < links.offsets[node + 1]; slot += 1) {
        visit(links.targets[slot], compact.relationOf(links.links[slot], links.kinds[slot]) ?? "");
      }
    },
  };
};

/** How much a word in the name counts beside the same word in the text. */
const NAME_WEIGHT = 0.6;

/**
 * Finds nodes by their words: BM25 over each note's text as this session read it, and over its name.
 * A Dataset that keeps no text is searched by name alone. Made at the first search, and again after a read.
 */
const searchOf = (dataset: ImportedDataset) => {
  const { compact } = dataset.index;
  let made: { read: number; texts: TermIndex; names: TermIndex } | null = null;
  const indexes = () => {
    if (made?.read === termDocsRead()) return made;
    const texts: [string, TermDoc][] = [];
    const names: [string, TermDoc][] = [];
    for (let node = 0; node < compact.nodeCount; node += 1) {
      const path = compact.fieldValue(node, "path");
      const doc = typeof path === "string" ? termDocAt(path) : undefined;
      if (doc) texts.push([String(node), doc]);
      names.push([String(node), termDoc(compact.label(node))]);
    }
    // A folder or a tag has a name and nothing to read: where notes have text, only they are found.
    const read = new Set(texts.map(([id]) => id));
    made = { read: termDocsRead(), texts: termIndex(texts), names: termIndex(read.size > 0 ? names.filter(([id]) => read.has(id)) : names) };
    return made;
  };
  const readsText = () => indexes().texts.n > 0;
  const search = (words: string, limit: number): number[] => {
    const { texts, names } = indexes();
    const scores = bm25(texts, words);
    for (const [id, score] of bm25(names, words)) scores.set(id, (scores.get(id) ?? 0) + NAME_WEIGHT * score);
    return [...scores]
      .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
      .slice(0, limit)
      .map(([id]) => Number(id));
  };
  return { search, readsText };
};

const made = new WeakMap<ImportedDataset, RankSource>();

/** One per Dataset, so what a ranking works out about the file is worked out once. */
export const rankSourceOf = (dataset: ImportedDataset, importance: ImportanceRule | undefined): RankSource => {
  let source = made.get(dataset);
  if (!source) {
    const { search, readsText } = searchOf(dataset);
    source = {
      graph: rankGraphOf(dataset),
      search,
      readsText,
      rules: {
        ...(importance ? { importance } : {}),
        ...(dataset.directed ? {} : { undirected: true }),
        containment: new Map(
          dataset.blueprint.relations.flatMap((relation) =>
            relation.character === "containment" ? [[relation.name, relation.parentEnd] as const] : []
          )
        ),
      },
      kinds: dataset.blueprint.kinds.map((kind) => kind.name),
    };
    made.set(dataset, source);
  }
  return source;
};
