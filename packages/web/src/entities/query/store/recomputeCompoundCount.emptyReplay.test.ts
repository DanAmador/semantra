import { beforeEach, describe, expect, it } from "vitest";

import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import {
  queryResultRegistry,
  registerProducerResult,
} from "@/entities/query/lib/queryResultRegistryStore";
import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import {
  recomputeCompoundCount,
  useNamedQueryStore,
} from "@/entities/query/store/namedQueryStore";

// When a compound's children legitimately union to empty, both its registry record and
// `status.count` must follow to 0, or highlighting effectors paint a stale non-empty set.
describe("recomputeCompoundCount — empty union on a real recompute (CC9 r2)", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
    useNamedQueryStore.getState().clear();
  });

  const child = (id: string): NamedQuery => ({
    id,
    handle: id,
    producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  });

  const compound = (children: NamedQuery[]): NamedQuery => ({
    id: "compound-parent",
    handle: "compound_parent",
    producer: { kind: "compound", op: "union", children },
  });

  it("clears the parent's registry record when its children union to empty", () => {
    const c = child("child-a");
    const parent = compound([c]);
    const store = useNamedQueryStore.getState();
    store.upsert(c);
    store.upsert(parent);

    // First recompute: child has a populated result → parent unions non-empty.
    registerProducerResult(
      { kind: "pipeline", resultId: resultIdForNamedQuery(c), nodeIds: new Set(["n1", "n2"]) },
      { producerKind: "pipeline" }
    );
    recomputeCompoundCount(parent);
    expect(queryResultNodeIds(resultIdForNamedQuery(parent)).size).toBe(2);

    // The child is toggled off / removed → its result is gone. A REAL recompute
    // now unions to empty. The parent's registry record MUST follow to 0.
    queryResultRegistry.remove(resultIdForNamedQuery(c));
    recomputeCompoundCount(parent);

    // Registry + status must agree at 0 (no stale non-empty zombie).
    expect(queryResultNodeIds(resultIdForNamedQuery(parent)).size).toBe(0);
    expect(
      useNamedQueryStore.getState().status["compound_parent"]?.count
    ).toBe(0);
  });
});
