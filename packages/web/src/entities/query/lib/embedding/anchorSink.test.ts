import { beforeEach, describe, expect, it, vi } from "vitest";

// The vector store is stubbed: `scoreAnchorSimilarity` delegates ALL network to
// `ensureEntityVectors`, so mocking it here proves the scoring path makes zero fetch calls.
vi.mock("@/entities/query/lib/wikidataVectorClient", () => ({
  ensureEntityVectors: vi.fn(),
}));

import { scoreAnchorSimilarity } from "./anchorSink";

import { ensureEntityVectors } from "@/entities/query/lib/wikidataVectorClient";


const mockedEnsure = vi.mocked(ensureEntityVectors);

describe("scoreAnchorSimilarity", () => {
  beforeEach(() => {
    mockedEnsure.mockReset();
  });

  it("scores candidates by cosine to the anchor and fans QIDs back to node ids", async () => {
    // Anchor Q1 = [1,0]. Candidates: Q2=[1,0] (dot 1), Q3=[0,1] (0), Q4=[-1,0] (-1).
    mockedEnsure.mockResolvedValue(
      new Map<string, Float32Array>([
        ["Q1", new Float32Array([1, 0])],
        ["Q2", new Float32Array([1, 0])],
        ["Q3", new Float32Array([0, 1])],
        ["Q4", new Float32Array([-1, 0])],
      ])
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await scoreAnchorSimilarity({
      anchorNodeId: "src:Q1",
      candidateNodeIds: ["src:Q2", "src:Q3", "src:Q4"],
    });
    // The scoring path itself never touches the network.
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    expect(result).not.toBeNull();
    const byNode = new Map(result!.matches.map((m) => [m.nodeId, m.score]));
    expect(byNode.get("src:Q2")).toBeCloseTo(1);
    expect(byNode.get("src:Q3")).toBeCloseTo(0);
    expect(byNode.get("src:Q4")).toBeCloseTo(-1);

    // Anchor + candidate QIDs are resolved through the vector store exactly once.
    expect(mockedEnsure).toHaveBeenCalledTimes(1);
    const ensuredIds = mockedEnsure.mock.calls[0][0].ids;
    expect([...ensuredIds].sort()).toEqual(["Q1", "Q2", "Q3", "Q4"]);
  });

  it("fans a QID scored once back to every scene node carrying it", async () => {
    mockedEnsure.mockResolvedValue(
      new Map<string, Float32Array>([
        ["Q1", new Float32Array([1, 0])],
        ["Q2", new Float32Array([0.6, 0.8])],
      ])
    );

    const result = await scoreAnchorSimilarity({
      anchorNodeId: "src:Q1",
      // Two scene nodes share QID Q2 (e.g. same entity from two sub-fetches).
      candidateNodeIds: ["a:Q2", "b:Q2"],
    });

    expect(result).not.toBeNull();
    const byNode = new Map(result!.matches.map((m) => [m.nodeId, m.score]));
    expect(byNode.get("a:Q2")).toBeCloseTo(0.6);
    expect(byNode.get("b:Q2")).toBeCloseTo(0.6);
  });

  it("returns null when the anchor has no resolvable QID", async () => {
    const result = await scoreAnchorSimilarity({
      anchorNodeId: "src:not-a-qid",
      candidateNodeIds: ["src:Q2"],
    });
    expect(result).toBeNull();
    expect(mockedEnsure).not.toHaveBeenCalled();
  });

  it("returns an empty match set when the anchor vector never resolves", async () => {
    // Candidate vectors present, anchor vector missing (cold + backfill miss).
    mockedEnsure.mockResolvedValue(
      new Map<string, Float32Array>([["Q2", new Float32Array([1, 0])]])
    );
    const result = await scoreAnchorSimilarity({
      anchorNodeId: "src:Q1",
      candidateNodeIds: ["src:Q2"],
    });
    expect(result).toEqual({ matches: [] });
  });
});
