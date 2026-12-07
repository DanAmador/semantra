import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { handleBase, type GroupingQuery } from "@/entities/query/model/liveGrouping";
import { uniqueHandle } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * Test seed: a drawn Grouping line that is NOT the live Group by, as a frozen copy or an old
 * saved line is stored. `setLiveGrouping` writes the one live line, so a test that needs a
 * second Grouping line (two lines splitting the switches, a switch order, a copy) seeds it here
 * through the store's `upsert`. It arranges and outlines unless told otherwise, and is on (`enabled: false` switches it off after it was on).
 */
export const seedDrawnGrouping = (
  spec: GroupingSpec,
  patch: {
    id?: string;
    enabled?: boolean;
    arrange?: boolean;
    outline?: boolean;
    label?: string;
  } = {}
): GroupingQuery => {
  const store = useNamedQueryStore.getState();
  const handle = uniqueHandle(handleBase(spec), new Set(store.queries.map((query) => query.handle)));
  const line: GroupingQuery = {
    id: patch.id ?? `grouping:drawn-${handle}`,
    handle,
    label: patch.label ?? printGrouping(spec),
    origin: "user",
    producer: {
      kind: "grouping",
      keys: spec.keys.map((key) => ({ ...key })),
      ...(spec.scope ? { scope: spec.scope } : {}),
      arrange: patch.arrange ?? true,
      outline: patch.outline ?? true,
    },
  };
  store.upsert(line);
  // Switched off after being on, as an older line is left: it keeps the stamp it was enabled with.
  if (patch.enabled === false) store.setEnabled(line.id, false);
  return useNamedQueryStore.getState().queries.find((query) => query.id === line.id) as GroupingQuery;
};
