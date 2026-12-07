import { beforeEach, describe, expect, it, vi } from "vitest";

// Both scoring backends are mocked so the branch is observable in isolation:
// an anchor-sink job must hit the LOCAL cosine path (`scoreAnchorSimilarity`)
// and NEVER the network text-search path (`executeSemanticSearch`).
vi.mock("@/entities/query/lib/embedding/anchorSink", () => ({
  scoreAnchorSimilarity: vi.fn(),
}));
vi.mock("@/entities/query/lib/semanticSearchDispatch", () => ({
  executeSemanticSearch: vi.fn(),
  sourceSupportsSemanticSearch: vi.fn(() => true),
}));

import { rememberLastMatches, runSemanticJob } from "./useSemanticQueryRuntime";

import { scoreAnchorSimilarity } from "@/entities/query/lib/embedding/anchorSink";
import { mergeSemanticProjectMatches } from "@/entities/query/lib/semanticQueryResults";
import { executeSemanticSearch } from "@/entities/query/lib/semanticSearchDispatch";


const mockedAnchor = vi.mocked(scoreAnchorSimilarity);
const mockedExec = vi.mocked(executeSemanticSearch);

const anchorJob = {
  params: {
    queryText: "Douglas Adams",
    threshold01: 0.5,
    limit: 500,
    scope: "attached-scene" as const,
    mode: "sink" as const,
    anchorNodeId: "Q42",
  },
  source: { sourceId: "src", sourceName: "Wikidata", connectorId: "wikidata" as const },
  candidateIds: ["src:Q1", "src:Q2"],
};

const textJob = {
  params: {
    queryText: "space opera",
    threshold01: 0.5,
    limit: 500,
    scope: "attached-scene" as const,
    mode: "sink" as const,
  },
  source: { sourceId: "src", sourceName: "Wikidata", connectorId: "wikidata" as const },
  candidateIds: ["src:Q1", "src:Q2"],
};

describe("runSemanticJob branch (EC5)", () => {
  beforeEach(() => {
    mockedAnchor.mockReset();
    mockedExec.mockReset();
  });

  it("routes an anchor-sink job to local cosine, never to executeSemanticSearch", async () => {
    mockedAnchor.mockResolvedValue({ matches: [{ nodeId: "src:Q2", score: 0.9 }] });

    const result = await runSemanticJob(anchorJob, new AbortController().signal);

    expect(mockedExec).not.toHaveBeenCalled();
    expect(mockedAnchor).toHaveBeenCalledTimes(1);
    expect(mockedAnchor.mock.calls[0][0]).toMatchObject({
      anchorNodeId: "Q42",
      candidateNodeIds: ["src:Q1", "src:Q2"],
    });
    expect(result?.matches[0].nodeId).toBe("src:Q2");
  });

  it("routes a text-sink job to executeSemanticSearch, never to the anchor path", async () => {
    mockedExec.mockResolvedValue({ matches: [{ nodeId: "src:Q1", score: 0.7 }] });

    const result = await runSemanticJob(textJob, new AbortController().signal);

    expect(mockedAnchor).not.toHaveBeenCalled();
    expect(mockedExec).toHaveBeenCalledTimes(1);
    expect(result?.matches[0].nodeId).toBe("src:Q1");
  });

  it("anchor matches produce influence rows through mergeSemanticProjectMatches", async () => {
    mockedAnchor.mockResolvedValue({
      matches: [
        { nodeId: "src:Q2", score: 0.9 },
        { nodeId: "src:Q1", score: 0.1 },
      ],
    });

    const result = await runSemanticJob(anchorJob, new AbortController().signal);

    const { rows } = mergeSemanticProjectMatches({
      queryId: "wikidata:anchor-sink:Q42",
      threshold01: 0.5,
      projects: [
        {
          sourceId: "src",
          sourceName: "Wikidata",
          matches: result!.matches,
          status: "ready" as const,
        },
      ],
      scene: {
        hasNode: () => true,
        getNodeAttributes: () => ({ label: "n" }),
      },
    });

    const byNode = new Map(rows.map((r) => [r.nodeId, r]));
    // 0.9 clears the 0.5 threshold; 0.1 does not.
    expect(byNode.get("src:Q2")?.passesThreshold).toBe(true);
    expect(byNode.get("src:Q1")?.passesThreshold).toBe(false);
  });
});

describe("rememberLastMatches", () => {
  const matches = [{ nodeId: "src:Q1", score: 0.9 }];

  it("keeps what a search last scored while its job runs, even while the new scoring has no data", () => {
    const kept = new Map<string, { nodeId: string; score: number }[]>();
    rememberLastMatches(kept, [{ searchKey: "a", matches }]);
    rememberLastMatches(kept, [{ searchKey: "a", matches: undefined }]);
    expect(kept.get("a")).toBe(matches);
  });

  it("forgets a search no job runs, and every search once the last sink is removed", () => {
    const kept = new Map<string, { nodeId: string; score: number }[]>();
    rememberLastMatches(kept, [
      { searchKey: "a", matches },
      { searchKey: "b", matches },
    ]);
    rememberLastMatches(kept, [{ searchKey: "b", matches: undefined }]);
    expect([...kept.keys()]).toEqual(["b"]);
    rememberLastMatches(kept, []);
    expect(kept.size).toBe(0);
  });
});
