import { passagesOf } from "@semantra/core";
import { ANSWER_LIMITS, type AnswerNode } from "@semantra/core/api";

import type { FileNodeAt } from "@/entities/query/lib/importedConnector/fileNodes";

/**
 * The words behind an answer: for each note the plan drew, its passage that shares most words with
 * the question; of those the best few go with the request. Plain word matching: it needs no
 * download and runs in milliseconds.
 */

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/** How many of the question's words the passage holds. */
const scoreOf = (question: ReadonlySet<string>, passage: string): number => {
  const words = wordsOf(passage);
  let score = 0;
  for (const word of question) if (words.has(word)) score += 1;
  return score;
};

/** The note's passage closest to the question; its first one when none shares a word. */
export const bestPassage = (question: ReadonlySet<string>, text: string): { text: string; score: number } | null => {
  let best: { text: string; score: number } | null = null;
  for (const passage of passagesOf(text.replace(FRONTMATTER, ""))) {
    const score = scoreOf(question, passage);
    if (!best || score > best.score) best = { text: passage, score };
  }
  return best;
};

/**
 * The nodes, the best few carrying a passage of their note. `at` says where a node's note is;
 * `read` gives its text, or null when it cannot be read, which leaves the node with its name alone.
 */
export const withPassages = async (
  question: string,
  nodes: readonly AnswerNode[],
  at: (id: string) => FileNodeAt | null,
  read: (at: FileNodeAt) => Promise<string | null>,
): Promise<AnswerNode[]> => {
  const asked = wordsOf(question);
  const found: { id: string; text: string; score: number }[] = [];
  // One at a time: the first read may ask the person to allow the folder again.
  for (const node of nodes) {
    const where = at(node.id);
    const text = where ? await read(where) : null;
    const best = text ? bestPassage(asked, text) : null;
    if (best) found.push({ id: node.id, ...best });
  }
  const kept = new Map(
    found
      .sort((a, b) => b.score - a.score)
      .slice(0, ANSWER_LIMITS.passages)
      .map((passage) => [passage.id, passage.text.slice(0, ANSWER_LIMITS.passage)]),
  );
  return nodes.map((node) => (kept.has(node.id) ? { ...node, text: kept.get(node.id) } : node));
};
