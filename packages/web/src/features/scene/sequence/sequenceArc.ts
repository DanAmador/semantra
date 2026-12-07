import type { QuerySequence } from "@/entities/query/model/querySequence";

export interface BlockDelta {
  index: number;
  added: number;
  removed: number;
}

/**
 * What each block adds and removes relative to its predecessor.
 *
 * Blocks are declarative, so this is a derived READING of the sequence, never how
 * the sequence is stored or replayed. It exists so an authored arc can be checked
 * against the shape §2.1 asks for.
 */
export const describeSequenceArc = (sequence: QuerySequence): BlockDelta[] =>
  sequence.blocks.map((block, index) => {
    const previous = new Set(sequence.blocks[index - 1]?.enables ?? []);
    const current = new Set(block.enables);
    return {
      index,
      added: [...current].filter((handle) => !previous.has(handle)).length,
      removed: [...previous].filter((handle) => !current.has(handle)).length,
    };
  });

/**
 * Does this sequence end by pruning?
 *
 * Pruning is the property a declarative model uniquely enables. If the shipped
 * example only ever grows, nobody discovers that scrubbing is reversible or that a
 * block is a state rather than a step. The one example that ships is the one that
 * teaches the model, so its final block must remove strictly more than it adds.
 */
export const isPruningArc = (sequence: QuerySequence): boolean => {
  if (sequence.blocks.length < 2) return false;
  const last = describeSequenceArc(sequence).at(-1);
  return last !== undefined && last.removed > last.added;
};
