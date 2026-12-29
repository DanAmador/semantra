import { bm25, passagesOf, termDoc, termIndex } from "@semantra/core";
import { ANSWER_LIMITS, type AnswerNode } from "@semantra/core/api";

import type { FileNodeAt } from "@/entities/query/lib/importedConnector/fileNodes";

/**
 * The words behind an answer: for each note the plan drew, its passage that shares most words with
 * the question; of those the best few go with the request. Plain word matching: it needs no
 * download and runs in milliseconds.
 */

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** Of one note at most this many, so one long note does not crowd the others out. */
const PER_NOTE = 2;

/**
 * The nodes, some carrying words of their note: every note's closest passage first, then the closest
 * second ones, up to the request's cap. `at` says where a node's note is; `read` gives its text, or
 * null when it cannot be read, which leaves the node with its name alone.
 */
export const withPassages = async (
  question: string,
  nodes: readonly AnswerNode[],
  at: (id: string) => FileNodeAt | null,
  read: (at: FileNodeAt) => Promise<string | null>,
): Promise<AnswerNode[]> => {
  const found: { id: string; text: string; at: number; score: number }[] = [];
  // One at a time: the first read may ask the person to allow the folder again.
  for (const node of nodes) {
    const where = at(node.id);
    const text = where ? await read(where) : null;
    if (text) passagesOf(text.replace(FRONTMATTER, "")).forEach((passage, index) => found.push({ id: node.id, text: passage, at: index, score: 0 }));
  }
  const scores = bm25(termIndex(found.map((passage, index) => [String(index), termDoc(passage.text)] as const)), question);
  found.forEach((passage, index) => {
    passage.score = scores.get(String(index)) ?? 0;
  });
  found.sort((a, b) => b.score - a.score || a.at - b.at);
  const taken = new Map<string, typeof found>();
  // A note's first passage stands for it even when it shares no word; a second one has to earn its place.
  const ranked = found.map((passage) => {
    const of = taken.get(passage.id) ?? [];
    taken.set(passage.id, [...of, passage]);
    return { passage, round: of.length };
  });
  const kept = ranked
    .filter(({ passage, round }) => round < PER_NOTE && (round === 0 || passage.score > 0))
    .sort((a, b) => a.round - b.round)
    .slice(0, ANSWER_LIMITS.passages);
  const texts = new Map<string, string>();
  for (const { passage } of kept) {
    const before = texts.get(passage.id);
    texts.set(passage.id, (before ? `${before}\n[...]\n${passage.text}` : passage.text).slice(0, ANSWER_LIMITS.passage));
  }
  return nodes.map((node) => (texts.has(node.id) ? { ...node, text: texts.get(node.id) } : node));
};
