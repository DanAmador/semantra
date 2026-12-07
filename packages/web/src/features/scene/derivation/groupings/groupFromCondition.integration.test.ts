// @vitest-environment jsdom
// A line written by "+ Group from a condition" is a Group of a Grouping by query lines, holding
// the nodes the condition matches. Store level: the command, then the active Grouping.
import { beforeEach, describe, expect, it } from "vitest";

import { getActiveGroupings } from "./activeGroupings";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { readCondition } from "@/entities/query/command/text/condition";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { hydrateWorkspace, parseWorkspaceDocV1, serializeWorkspace } from "@/entities/workspace/workspaceDoc";

const PAYLOAD = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { source_file: "src/a.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { source_file: "docs/README.md" } },
  ],
  links: [],
};

beforeEach(async () => {
  queryResultRegistry.clear();
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
});

describe("a Group from a condition", () => {
  it("becomes a query:<id> Group of the queries Grouping holding the matching nodes", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    const read = readCondition("kind = code");
    if (!read.ok) throw new Error(read.message);
    await runQueryCommand({ family: "traversal", kind: "addLine", source: read.source, label: "Code", handle: "Code" });

    const written = useNamedQueryStore.getState().queries.find((query) => query.producer.kind === "pipeline")!;
    expect(written.action).toBeUndefined();
    const outline = getActiveGroupings().outline!;
    expect(outline.spec.keys).toEqual([{ kind: "queries" }]);
    expect(outline.groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      [`query:${written.id}`, "Code", 2],
      ["query:none", "In no query", 1],
    ]);
    expect(outline.membership.get("main")).toEqual([`query:${written.id}`]);
    expect(outline.membership.get("readme")).toEqual(["query:none"]);
  });

  it("round-trips through the workspace serialiser: the action-less line comes back, and is still a Group", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    const read = readCondition("kind = code");
    if (!read.ok) throw new Error(read.message);
    await runQueryCommand({ family: "traversal", kind: "addLine", source: read.source, label: "Code", handle: "Code" });
    const pipelineLine = () => useNamedQueryStore.getState().queries.find((query) => query.producer.kind === "pipeline")!;
    const before = pipelineLine();

    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
    const saved = doc.namedQueries.find((query: { id: string }) => query.id === before.id);
    expect(saved).toBeDefined();
    expect(saved.action).toBeUndefined();

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    // The load empties the Scene; a source materializes its nodes again, and the line holds them.
    await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });

    const after = pipelineLine();
    expect(after).toEqual(before);
    expect(after.action).toBeUndefined();
    const outline = getActiveGroupings().outline!;
    expect(outline.groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      [`query:${before.id}`, "Code", 2],
      ["query:none", "In no query", 1],
    ]);
  });
});
