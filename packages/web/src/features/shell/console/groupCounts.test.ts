import { describe, expect, it } from "vitest";

import { groupingRegionCount } from "./groupCounts";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

// A Graphify-shaped scene: paths and communities.
const SCENE = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { community: 1, source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { community: 1, source_file: "src/a.ts" } },
    { id: "b", label: "b.ts", type: "code", properties: { community: 1, source_file: "src/b.ts" } },
    { id: "c", label: "c.ts", type: "code", properties: { community: 2, source_file: "src/c.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { community: 2, source_file: "docs/README.md" } },
    { id: "guide", label: "guide.md", type: "document", properties: { community: 2, source_file: "docs/guide.md" } },
    { id: "faq", label: "faq.md", type: "document", properties: { community: 2, source_file: "docs/faq.md" } },
  ],
  links: [
    { id: "main-a", source: "main", target: "a", type: "contains" },
    { id: "readme-guide", source: "readme", target: "guide", type: "references" },
  ],
};

describe("how many Groups a key would make", () => {
  it("counts the territories each spec draws, from the engine's membership", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    expect(groupingRegionCount(brain, { keys: [{ kind: "folder" }] })).toBe(2);
    expect(groupingRegionCount(brain, { keys: [{ kind: "field", field: "community" }] })).toBe(2);
    expect(groupingRegionCount(brain, { keys: [{ kind: "field", field: "kind" }] })).toBe(2);
  });

  it("recounts after the graph changes", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    expect(groupingRegionCount(brain, { keys: [{ kind: "folder" }] })).toBe(2);
    await brain.ingest({
      nodes: [
        { id: "x", label: "x.ts", type: "code", properties: { source_file: "lib/x.ts" } },
        { id: "y", label: "y.ts", type: "code", properties: { source_file: "lib/y.ts" } },
        { id: "z", label: "z.ts", type: "code", properties: { source_file: "lib/z.ts" } },
      ],
      links: [],
    });
    expect(groupingRegionCount(brain, { keys: [{ kind: "folder" }] })).toBe(3);
  });
});
