// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// The read Worker hands back copies of what it was given (a structured clone each way). A test run
// has no Worker, so the runner is made to copy here as a Worker does: nothing that crosses it may
// be told apart by identity.
vi.mock("@/entities/query/lib/importedConnector/readRunner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/query/lib/importedConnector/readRunner")>();
  const run = async (task: never, input: never) => structuredClone(await actual.readRunner.run(task, structuredClone(input)));
  return { readRunner: { ...actual.readRunner, run } };
});

import { importGraphFile } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/** A small file of Graphify's shape, its ids its own. */
const graphJson = (prefix: string) => ({
  nodes: [
    { id: `${prefix}-a`, label: `${prefix} one`, file_type: "code", community: 0, community_name: "Core" },
    { id: `${prefix}-b`, label: `${prefix} two`, file_type: "document", community: 1, community_name: "Docs" },
  ],
  links: [{ source: `${prefix}-a`, target: `${prefix}-b`, relation: "references", confidence: "EXTRACTED" }],
});

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSavedMappingsStore.getState().replaceAll([]);
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
});

describe("rereadImportedDataset, with the read on a Worker (copies, not the same objects)", () => {
  it("stacks a file the Mapping reads from: it is found by its place among the files, not by identity", async () => {
    const first = await importGraphFile({ name: "alpha.graph.json", text: JSON.stringify(graphJson("alpha")) });
    expect(useGraphStore.getState().brain.graph.order).toBe(2);

    const result = await rereadImportedDataset(first.sourceId, {
      addFiles: [{ name: "beta.graph.json", json: graphJson("beta") }],
    });

    expect(result).toEqual({ ok: true });
    expect(getImportedDataset(first.sourceId)!.files.map((file) => file.name)).toEqual(["alpha.graph.json", "beta.graph.json"]);
    expect(useGraphStore.getState().brain.graph.order).toBe(4);
  });

  it("still refuses a stacked file the Mapping reads nothing from, and names it", async () => {
    const first = await importGraphFile({ name: "alpha.graph.json", text: JSON.stringify(graphJson("alpha")) });
    const result = await rereadImportedDataset(first.sourceId, {
      addFiles: [
        { name: "beta.graph.json", json: graphJson("beta") },
        { name: "notes.json", json: { title: "Shopping", items: "milk, eggs" } },
      ],
    });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('"notes.json" has nothing to add') });
    expect(getImportedDataset(first.sourceId)!.files).toHaveLength(1);
  });

  it("reads a Dataset's files again with a chosen Ready mapping", async () => {
    const first = await importGraphFile({ name: "alpha.graph.json", text: JSON.stringify(graphJson("alpha")) });
    await rereadImportedDataset(first.sourceId, { fresh: true });
    expect(getImportedDataset(first.sourceId)!.readWith).toBeNull();
    await expect(rereadImportedDataset(first.sourceId, { readWith: "graphify" })).resolves.toEqual({ ok: true });
    expect(getImportedDataset(first.sourceId)!.readWith).toEqual({ id: "graphify", name: "Graphify" });
  });
});
