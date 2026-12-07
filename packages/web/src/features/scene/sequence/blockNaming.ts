import {
  capturableHandles,
  type CapturableQuery,
  type QueryBlock,
} from "@/entities/query/model/querySequence";

/**
 * What a block is called, on every surface that names one: the Timeline Panel's tile,
 * the top bar's "Step" title, and the Scene Queries header. They used to each
 * derive it, and a tour beat read "The lines are relationships" on its tile
 * while the top bar called the same block "Block 2".
 *
 * An explicit label wins (renaming is a deliberate act), then the beat's own
 * title, then the 1-based position.
 */
export const blockTitle = (block: QueryBlock, index: number): string =>
  block.label ?? block.narration?.title ?? `Block ${index + 1}`;

/**
 * The name Capture gives a new block: the label of the NEWEST query a capture
 * would record, i.e. what the visitor most likely just made. Store order is
 * insertion order (`upsert` appends new ids and replaces existing ones in
 * place), so the newest is the last capturable row.
 *
 * `undefined` when there is nothing usable, NOT a literal "Block N": the tile
 * already falls back to its position through {@link blockTitle}, and a stored
 * "Block 3" would go stale the moment the block is moved. An unlabelled newest
 * query also falls back, rather than borrowing an OLDER query's name and
 * titling the block after something it is not about.
 *
 * Same population as `capturableHandles`, so a block is never named after a
 * query it does not contain.
 */
export const captureLabel = (
  queries: readonly (CapturableQuery & { label?: string })[],
): string | undefined => {
  const capturable = new Set(capturableHandles(queries));
  // A reverse scan rather than `findLast`, which this project's lib target lacks.
  const newest = [...queries].reverse().find((query) => capturable.has(query.handle));
  return newest?.label?.trim() || undefined;
};
