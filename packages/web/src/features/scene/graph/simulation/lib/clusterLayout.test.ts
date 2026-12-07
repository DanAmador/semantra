import { describe, expect, it } from "vitest";

import {
  buildClusterLayout,
  resolveClusterMetaParams,
} from "@/features/scene/graph/simulation/lib/clusterLayout";

const meta = resolveClusterMetaParams({
  radius: 900,
  spreadRadius: 220,
  shellSpacing: 50,
  jitterStrength: 0.35,
});

describe("clusterLayout", () => {
  it("assigns distinct stable offsets to same-kind nodes", () => {
    const nodes = [
      { id: "node-a", type: "Person" },
      { id: "node-b", type: "Person" },
      { id: "node-c", type: "Person" },
    ];

    const first = buildClusterLayout({
      nodes,
      getNodeId: (node) => node.id,
      getKind: (node) => node.type,
      meta,
    });
    const second = buildClusterLayout({
      nodes,
      getNodeId: (node) => node.id,
      getKind: (node) => node.type,
      meta,
    });

    const firstOffset = first.offsetsByNodeId.get("node-a");
    const secondOffset = first.offsetsByNodeId.get("node-b");
    const repeatedOffset = second.offsetsByNodeId.get("node-a");

    expect(firstOffset).toBeDefined();
    expect(secondOffset).toBeDefined();
    expect(firstOffset).not.toEqual(secondOffset);
    expect(firstOffset).toEqual(repeatedOffset);
  });

  it("creates separate kind centers", () => {
    const layout = buildClusterLayout({
      nodes: [
        { id: "person-1", type: "Person" },
        { id: "company-1", type: "Company" },
      ],
      getNodeId: (node) => node.id,
      getKind: (node) => node.type,
      meta,
    });

    expect(layout.centersByKind.get("Person")).toBeDefined();
    expect(layout.centersByKind.get("Company")).toBeDefined();
    expect(layout.centersByKind.get("Person")).not.toEqual(
      layout.centersByKind.get("Company")
    );
  });
});
