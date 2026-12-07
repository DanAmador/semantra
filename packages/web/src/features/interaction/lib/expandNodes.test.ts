import { afterEach, describe, expect, it, vi } from "vitest";

import { collapseNode, isNodeCollapsed } from "./collapseNode";
import { expandNodesBatched, findExpandableNodeIds } from "./expandNodes";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import "@/entities/query/lib/connectors";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

afterEach(() => {
  useNamedQueryStore.getState().clear();
});

const addWikidataNode = (brain: ReturnType<typeof createGraphologyBrain>, id: string, qid: string) => {
  brain.mutate.addNode(id, {
    id,
    label: id,
    type: "Node",
    active: true,
    properties: { wikidataId: qid, sourceId: "src-1" },
  });
};

describe("findExpandableNodeIds", () => {
  it("keeps client-fetch nodes whose neighbours are not yet loaded, drops the rest", () => {
    const brain = createGraphologyBrain();
    addWikidataNode(brain, "n-unloaded", "Q1"); // no expand query → expandable
    addWikidataNode(brain, "n-loaded", "Q2"); // has a materialized expand → not
    brain.mutate.addNode("plain", { id: "plain", label: "plain", type: "Node", active: true });

    const store = useNamedQueryStore.getState();
    store.upsert({
      id: "wikidata:expand:Q2",
      handle: "wikidataexpandq2",
      label: "Expand Wikidata: Q2",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "src-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q2", label: "Q2" },
            depth: 1,
            direction: "both",
            limit: 80,
          },
        },
      },
    });
    store.setStatus("wikidataexpandq2", {
      state: "done",
      materializations: [
        { sourceId: "src-1", payload: { nodes: [{ id: "n-loaded", label: "n-loaded", type: "Node" }], links: [] } },
      ],
    });

    expect(findExpandableNodeIds(brain, ["n-unloaded", "n-loaded", "plain"])).toEqual(["n-unloaded"]);
  });

  it("ignores ids that are not in the graph", () => {
    const brain = createGraphologyBrain();
    addWikidataNode(brain, "n1", "Q1");
    expect(findExpandableNodeIds(brain, ["n1", "ghost"])).toEqual(["n1"]);
  });
});

describe("expandNodesBatched", () => {
  it("lifts a fold left on a node whose graph left the Scene before it brings it back, as the node menu's Expand does (067)", () => {
    const brain = createGraphologyBrain();
    addWikidataNode(brain, "n", "Q1");
    collapseNode(brain, "n", { nodeIds: ["gone"], members: byId(["gone"]) });
    const expand = vi.spyOn(connectorForNode(brain, "n")!.nodeExpand!, "expand").mockImplementation(() => {});

    expect(expandNodesBatched(brain, ["n"])).toEqual(["n"]);

    expect(isNodeCollapsed(brain, "n")).toBe(false);
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === "collapse-fold:n")?.enabled).toBe(false);
    expect(expand).toHaveBeenCalledTimes(1);
    expand.mockRestore();
  });
});
