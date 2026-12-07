import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "./graphologyBrain";

describe("ingest: a node that brings its own id is that node", () => {
  it("never takes another node's attributes for sharing its name (CAD exports repeat part names)", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({
      // Same Dataset, so the same stamped `sourceId`, as every node of one import has.
      nodes: [{ id: "screw-1", label: "Hex screw M6 x 30", type: "Part", properties: { sourceId: "cad", gltfIndex: 23, onlyOnFirst: true } }],
      links: [],
    });

    const result = await brain.ingest({
      nodes: [{ id: "screw-2", label: "Hex screw M6 x 30", type: "Part", properties: { sourceId: "cad", gltfIndex: 24 } }],
      links: [],
    });

    expect(result.nodes.map((entry) => entry.status)).toEqual(["created"]);
    expect(brain.graph.getNodeAttribute("screw-2", "properties")).toEqual({ sourceId: "cad", gltfIndex: 24 });
    expect(brain.graph.order).toBe(2);
  });

  it("still merges into the node it names by id", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({ nodes: [{ id: "a", label: "A", type: "Part", properties: { first: 1 } }], links: [] });

    const result = await brain.ingest({ nodes: [{ id: "a", label: "A", type: "Part", properties: { second: 2 } }], links: [] });

    expect(result.nodes.map((entry) => entry.status)).toEqual(["merged"]);
    expect(brain.graph.getNodeAttribute("a", "properties")).toMatchObject({ first: 1, second: 2 });
  });
});
