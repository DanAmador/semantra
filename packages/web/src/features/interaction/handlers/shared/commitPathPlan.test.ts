import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/entities/query/lib/connectors"; // Boot-time connector registration (WS-N C-4)
import { commitPathPlan } from "./commitPathPlan";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { RemoteCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { PathPlan } from "@/features/interaction/lib/pathResolution";

vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: vi.fn(),
}));

describe("commitPathPlan", () => {
  const connectorPlan: PathPlan = {
    type: "connector",
    connectorId: "wikidata",
    sourceId: "src-1",
    sourceEntityId: "node-1",
    sourceLabel: "Node 1",
    targetEntityId: "node-2",
    targetLabel: "Node 2",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useNamedQueryStore.setState({ queries: [] });
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
  });

  it("creates a local path query for connector plan", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("node-1", { id: "node-1", label: "Node 1" });
    brain.mutate.addNode("node-2", { id: "node-2", label: "Node 2" });
    commitPathPlan(brain, connectorPlan);

    expect(runQueryCommand).not.toHaveBeenCalled();
    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(1);
    expect(queries[0]?.producer).toMatchObject({
      kind: "pipeline",
      source: {
        kind: "path",
      },
    });
  });

  it("creates a local path query for local plan", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("a", { id: "a", label: "A", type: "T", active: true });
    brain.mutate.addNode("b", { id: "b", label: "B", type: "T", active: true });
    brain.mutate.addEdge("e1", "a", "b", { id: "e1", source: "a", target: "b", type: "rel", active: true });

    commitPathPlan(brain, {
      type: "local",
      anchorNodeId: "a",
      targetNodeId: "b",
    });

    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(1);
    expect(queries[0]?.producer).toMatchObject({
      kind: "pipeline",
      source: {
        kind: "path",
      },
    });
  });
});
