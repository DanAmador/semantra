import { beforeEach, describe, expect, it } from "vitest";

import { queryResultNodeIds } from "./queryResultRegistry";
import {
  queryResultRegistry,
  registerProducerResult,
} from "./queryResultRegistryStore";

/**
 * `registerProducerResult` always replaces the prior record for its `resultId`, even with an
 * empty `nodeIds` set; no "idempotent empty-replay" guard exists on purpose (see recompute test).
 */
describe("registerProducerResult write contract (CC9)", () => {
  const RESULT_ID = "selection:current";

  beforeEach(() => {
    queryResultRegistry.clear();
  });

  it("applies a legitimate update when a known producer re-registers with real data", () => {
    registerProducerResult(
      { kind: "pipeline", resultId: RESULT_ID, nodeIds: new Set(["a"]) },
      { producerKind: "pipeline" }
    );
    registerProducerResult(
      { kind: "pipeline", resultId: RESULT_ID, nodeIds: new Set(["a", "b"]) },
      { producerKind: "pipeline" }
    );

    expect([...queryResultNodeIds(RESULT_ID)].sort()).toEqual(["a", "b"]);
  });

  it("lets a same-producer re-register with EMPTY nodeIds clear the record (no idempotent guard)", () => {
    registerProducerResult(
      {
        kind: "pipeline",
        resultId: RESULT_ID,
        nodeIds: new Set(["a", "b", "c", "d"]),
      },
      { producerKind: "pipeline" }
    );
    expect(queryResultNodeIds(RESULT_ID).size).toBe(4);

    // A genuine empty recompute for the same producer must NOT be swallowed —
    // the stored record follows to 0 so it can't diverge from status.count.
    registerProducerResult(
      { kind: "pipeline", resultId: RESULT_ID, nodeIds: new Set() },
      { producerKind: "pipeline" }
    );

    expect(queryResultNodeIds(RESULT_ID).size).toBe(0);
  });

  it("initializes fresh for a genuinely new (unknown) producer, even with empty nodeIds", () => {
    registerProducerResult(
      { kind: "pipeline", resultId: RESULT_ID, nodeIds: new Set() },
      { producerKind: "pipeline" }
    );

    expect(queryResultRegistry.get(RESULT_ID)).toBeDefined();
    expect(queryResultNodeIds(RESULT_ID).size).toBe(0);
  });

  // The record's storage `kind` and the provenance `producerKind` are separate
  // axes: a `sink` PRODUCER registers a `"generator"`-STORAGE record (mirroring
  // `semanticQueryResultStore.syncRegistry`). Both must follow the re-register.
  it("applies a storage-kind change for the same resultId", () => {
    registerProducerResult(
      { kind: "pipeline", resultId: RESULT_ID, nodeIds: new Set(["a", "b"]) },
      { producerKind: "pipeline" }
    );
    registerProducerResult(
      {
        kind: "generator",
        resultId: RESULT_ID,
        sourceId: "src",
        nodeIds: new Set(["z"]),
      },
      { producerKind: "sink" }
    );

    expect(queryResultRegistry.get(RESULT_ID)?.kind).toBe("generator");
    expect(queryResultRegistry.get(RESULT_ID)?.provenance?.producerKind).toBe("sink");
    expect([...queryResultNodeIds(RESULT_ID)]).toEqual(["z"]);
  });
});
