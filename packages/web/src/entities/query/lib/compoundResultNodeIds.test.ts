import { afterEach, describe, expect, it } from "vitest";

import { compoundResultNodeIds } from "./compoundResultNodeIds";
import { queryResultRegistry } from "./queryResultRegistryStore";

import { resultIdForNamedQuery, type NamedQuery, type NamedQueryStatus } from "@/entities/query/model/namedQuery";

const remoteChild = (id: string, handle: string, depth = 0): NamedQuery =>
  ({
    id,
    handle,
    producer: {
      kind: "remote",
      plan: { operation: { kind: "lookup", depth } },
    } as NamedQuery["producer"],
  }) as NamedQuery;

describe("compoundResultNodeIds", () => {
  afterEach(() => {
    queryResultRegistry.clear();
  });

  it("returns a plain (non-compound) query's own registered result set", () => {
    const query = remoteChild("q1", "q1");
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(query),
      nodeIds: new Set(["a", "b"]),
    });

    expect(compoundResultNodeIds(query, {})).toEqual(["a", "b"]);
  });

  it("unions every child's registered result for a general compound", () => {
    const childA = remoteChild("a", "a");
    const childB = remoteChild("b", "b");
    const parent: NamedQuery = {
      id: "p",
      handle: "p",
      producer: { kind: "compound", op: "union", children: [childA, childB] },
    } as NamedQuery;
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(childA),
      nodeIds: new Set(["1"]),
    });
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(childB),
      nodeIds: new Set(["2"]),
    });

    expect(new Set(compoundResultNodeIds(parent, {}))).toEqual(new Set(["1", "2"]));
  });

  it("prefers depth>0 lookup (expand) leaves over the seed for a connector expansion", () => {
    const seed = remoteChild("seed", "seed", 0);
    const expandLeaf = remoteChild("leaf", "leaf", 1);
    const parent: NamedQuery = {
      id: "p",
      handle: "p",
      producer: { kind: "compound", op: "union", children: [seed, expandLeaf] },
    } as NamedQuery;
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(seed),
      nodeIds: new Set(["seed-node"]),
    });
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(expandLeaf),
      nodeIds: new Set(["expanded-node"]),
    });

    // The seed is a fetch prerequisite, not part of the visible expand result.
    expect(compoundResultNodeIds(parent, {})).toEqual(["expanded-node"]);
  });

  it("also folds in a child's materialization payload nodes from status, not just the registry", () => {
    const child = remoteChild("c", "c");
    const parent: NamedQuery = {
      id: "p",
      handle: "p",
      producer: { kind: "compound", op: "union", children: [child] },
    } as NamedQuery;
    const statusByHandle: Record<string, NamedQueryStatus> = {
      c: {
        materializations: [
          { sourceId: "s", payload: { nodes: [{ id: "payload-node" }] } as never },
        ],
      },
    };

    expect(compoundResultNodeIds(parent, statusByHandle)).toEqual(["payload-node"]);
  });
});
