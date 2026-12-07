import { describe, expect, it } from "vitest";

import { groupingGraphInputOf } from "./brainGroupingInput";
import { computeGroupingMembership } from "./groupingMembership";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * A node's Dataset is `properties.sourceId` (stamped by the connector); the node's own
 * `sourceId` names the query result that materialised it, which differs between two loads or an
 * expand of the same Dataset. Id-like fields such as `community` are scoped per Dataset, so the
 * input must carry the Dataset.
 */
const addNode = (brain: ReturnType<typeof createGraphologyBrain>, id: string, dataset: string, result: string) =>
  brain.mutate.addNode(id, {
    id,
    label: id,
    type: "code",
    active: true,
    sourceId: result,
    properties: { sourceId: dataset, community: 1 },
  });

describe("groupingGraphInputOf", () => {
  it("reads each node's Dataset from its properties", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "a", "dataset-1", "dataset-1:remote:load");
    const [node] = groupingGraphInputOf(brain).nodes;
    expect(node?.sourceId).toBe("dataset-1");
  });

  it("keeps one Dataset's community together, whichever query brought each node in", () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) addNode(brain, id, "dataset-1", "dataset-1:remote:load");
    for (const id of ["d", "e", "f"]) addNode(brain, id, "dataset-1", "dataset-1:remote:expand");
    for (const id of ["x", "y", "z"]) addNode(brain, id, "dataset-2", "dataset-2:remote:load");
    const { groups } = computeGroupingMembership(groupingGraphInputOf(brain), [{ kind: "field", field: "community" }]);
    // community 1 of dataset-1 (six nodes) and community 1 of dataset-2 (three): two Groups, not three.
    expect(groups.map((group) => group.memberCount).sort()).toEqual([3, 6]);
  });

  it("falls back to the node's own sourceId when its properties name none", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("w", { id: "w", label: "w", type: "x", active: true, sourceId: "wikidata" });
    expect(groupingGraphInputOf(brain).nodes[0]?.sourceId).toBe("wikidata");
  });
});
