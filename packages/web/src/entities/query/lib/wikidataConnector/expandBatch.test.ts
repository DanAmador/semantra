import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./wdqsFetch", () => ({ wdqsFetch: vi.fn() }));

import { loadExpandRows } from "./expandBatch";
import { qidFromRow } from "./identity";
import { WIKIDATA_ENTITY_PREFIX } from "./sparql";
import { wdqsFetch } from "./wdqsFetch";

import { queryClient } from "@/shared/api/queryClient";

const uri = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;

// A WDQS bindings response covering (item, neighbor) pairs, in the raw
// `{ value }` cell shape simplifyBindings expects.
const bindingsFor = (pairs: Array<[string, string]>) => ({
  ok: true,
  json: async () => ({
    results: {
      bindings: pairs.map(([item, neighbor]) => ({
        item: { value: uri(item) },
        neighbor: { value: uri(neighbor) },
        neighborLabel: { value: `L${neighbor}` },
        prop: { value: uri("P31") },
        propLabel: { value: "instance of" },
        direction: { value: "out" },
      })),
    },
  }),
});

const mockFetch = vi.mocked(wdqsFetch);

beforeEach(() => {
  queryClient.clear();
  mockFetch.mockReset();
});
afterEach(() => {
  queryClient.clear();
});

describe("loadExpandRows", () => {
  it("bins concurrent expands into a single WDQS request, attributed per item", async () => {
    mockFetch.mockResolvedValue(
      bindingsFor([["Q1", "Q100"], ["Q2", "Q200"]]) as unknown as Response
    );

    const [q1, q2] = await Promise.all([loadExpandRows("Q1"), loadExpandRows("Q2")]);

    expect(mockFetch).toHaveBeenCalledTimes(1); // one round-trip for both
    expect(q1.map((r) => qidFromRow(r, "neighbor"))).toEqual(["Q100"]);
    expect(q2.map((r) => qidFromRow(r, "neighbor"))).toEqual(["Q200"]);
  });

  it("serves a repeat expand of the same node from cache (no second request)", async () => {
    mockFetch.mockResolvedValue(bindingsFor([["Q1", "Q100"]]) as unknown as Response);

    await loadExpandRows("Q1");
    await loadExpandRows("Q1");

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("dedupes two in-flight loads of the same node", async () => {
    mockFetch.mockResolvedValue(bindingsFor([["Q1", "Q100"]]) as unknown as Response);

    const [a, b] = await Promise.all([loadExpandRows("Q1"), loadExpandRows("Q1")]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it("chunks batches larger than the WDQS-safe size across requests", async () => {
    mockFetch.mockResolvedValue(bindingsFor([]) as unknown as Response);

    const ids = Array.from({ length: 30 }, (_, i) => `Q${1000 + i}`);
    await Promise.all(ids.map((id) => loadExpandRows(id)));

    // 30 distinct entities, MAX_EXPAND_BATCH = 25 → two requests.
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("re-applies the per-item neighbour limit to each item's slice", async () => {
    mockFetch.mockResolvedValue(
      bindingsFor([["Q1", "Q100"], ["Q1", "Q101"], ["Q1", "Q102"]]) as unknown as Response
    );

    const rows = await loadExpandRows("Q1", 2, "both");

    expect(rows.map((r) => qidFromRow(r, "neighbor"))).toEqual(["Q100", "Q101"]);
  });

  it("does not share a request across differing directions", async () => {
    mockFetch.mockResolvedValue(bindingsFor([["Q1", "Q100"]]) as unknown as Response);

    await Promise.all([loadExpandRows("Q1", 80, "out"), loadExpandRows("Q1", 80, "in")]);

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
