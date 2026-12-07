import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import { isPrintedGroupingLabel, printGrouping, printGroupingKey } from "@/entities/query/command/text/groupingGrammar";
import {
  groupingSpecKey,
  sameGroupingNumber,
  type GroupingKey,
  type GroupingSpec,
} from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * The Grouping line's key words (#129): "Group by [folder ▾] then [community ▾]". Picking a key
 * edits the line itself, as the prototype does, so the line you are looking at is the one that
 * changes; the engine's commands still decide the switches.
 */

const sameKey = (a: GroupingKey, b: GroupingKey): boolean => {
  // One number is one key, whatever its Bands: a Grouping never splits the same number twice.
  if (a.kind === "number" && b.kind === "number") return sameGroupingNumber(a.number, b.number);
  return a.kind === b.kind && printGroupingKey(a) === printGroupingKey(b);
};

/**
 * The keys with `key` at `slot` (a slot past the end adds a nesting level). A key already used
 * at another level swaps places with the one it replaces, so a Grouping never names a key twice.
 */
export const keysWithSlot = (
  keys: readonly GroupingKey[],
  slot: number,
  key: GroupingKey
): GroupingKey[] => {
  const next = keys.map((existing) => ({ ...existing }));
  const at = Math.min(slot, next.length);
  const elsewhere = next.findIndex((existing, index) => index !== at && sameKey(existing, key));
  if (elsewhere !== -1) {
    if (at >= next.length) return next;
    const replaced = next[at]!;
    next[elsewhere] = replaced;
  }
  next[at] = { ...key };
  return next;
};

/** The keys without the one at `slot`; the first key stays, since a Grouping needs one. */
export const keysWithout = (keys: readonly GroupingKey[], slot: number): GroupingKey[] =>
  keys.length <= 1 ? keys.map((key) => ({ ...key })) : keys.filter((_key, index) => index !== slot);

/**
 * Rewrites the live Group by's keys in one synchronous run (one undo step): the line keeps its
 * id, handle, switches and colours, takes the new keys, and is switched on; its label follows the
 * keys unless the user renamed it, and its fold goes with the old keys. Any other id is a frozen copy and is not edited: no write.
 */
export const editGroupingKeys = (lineId: string, keys: readonly GroupingKey[]): void => {
  if (keys.length === 0 || lineId !== LIVE_GROUPING_ID) return;
  const line = liveGroupingLine(useNamedQueryStore.getState().queries);
  if (!line) return;

  const spec: GroupingSpec = {
    keys: keys.map((key) => ({ ...key })),
    ...(line.producer.scope ? { scope: line.producer.scope } : {}),
  };
  const sameSpec = groupingSpecKey(spec) === groupingSpecKey(line.producer);
  if (sameSpec && line.enabled !== false) return;

  const autoLabel = !line.label || isPrintedGroupingLabel(line.label, line.producer);
  const { fold, ...producer } = line.producer;
  useNamedQueryStore.getState().upsert({
    ...line,
    enabled: true,
    label: autoLabel ? printGrouping(spec) : line.label,
    // A layer means something else on other keys, so the fold stays only while the keys do.
    producer: { ...producer, keys: spec.keys, ...(sameSpec && fold ? { fold } : {}) },
  });
};
