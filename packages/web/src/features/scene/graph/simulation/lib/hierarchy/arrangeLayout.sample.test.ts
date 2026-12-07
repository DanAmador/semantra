import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { clusterKeysFor } from "./arrangeLayout";

import { useGraphStore } from "@/entities/brain/store";
import { importGraphify, resetImports } from "@/features/datasets/mapping/__fixtures__/importedDatasets";
import { buildClusterLayout, resolveClusterMetaParams } from "@/features/scene/graph/simulation/lib/clusterLayout";

beforeEach(resetImports);

/**
 * The Cluster preset on the shipped Graphify sample with nothing arranging (#119): it now sorts
 * by the Scene's default category, which for the sample is the kind the Blueprint reads from
 * `file_type`, so every node lands exactly where it did when Cluster sorted by `type`.
 */
describe("the Cluster preset on the Graphify sample, with nothing arranging", () => {
  it("sorts by the kind and lays every node out exactly as sorting by type did", async () => {
    await importGraphify();
    const brain = useGraphStore.getState().brain;
    const nodes: Array<{ id: string }> = [];
    brain.graph.forEachNode((id) => nodes.push({ id }));
    const meta = resolveClusterMetaParams(null);
    const getNodeId = (node: { id: string }) => node.id;

    const keys = clusterKeysFor(brain);
    expect(keys.key).toBe("category:kind");
    const now = buildClusterLayout({ nodes, getNodeId, getKind: (node) => keys.keyOf(node.id), meta });
    const byType = buildClusterLayout({
      nodes,
      getNodeId,
      getKind: (node) => brain.getNodeAttributes(node.id)?.type ?? null,
      meta,
    });

    expect(nodes).toHaveLength(393);
    expect(new Set(now.kindsByNodeId.values())).toEqual(new Set(["code", "concept", "rationale", "document"]));
    expect(now.kindsByNodeId).toEqual(byType.kindsByNodeId);
    expect(now.positionsByNodeId).toEqual(byType.positionsByNodeId);
  });
});
