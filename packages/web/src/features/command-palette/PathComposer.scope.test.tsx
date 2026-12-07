// @vitest-environment jsdom
// One path composer (#262): its picks come in two labelled groups, In the Scene and In <source>, and
// a dropped file's search covers only its own Dataset. Real data: the bundled Graphify sample and a
// second file, both read by the same import a drop runs.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { groupPathCandidates, PathComposer } from "./PathComposer";
import type { EntityPick, LocalEntity } from "./slotComposerKit";
import { useConnectorBindings } from "./useConnectorBindings";

import { useGraphStore } from "@/entities/brain/store";
import { pathCommandForEnds } from "@/entities/query/command/text/pathVerb";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { remoteHostForSource } from "@/entities/query/lib/remoteHost";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { queryClient } from "@/shared/api/queryClient";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Command } from "@/shared/ui";

installCommandPaletteDom();

// Read by path: under jsdom `import.meta.url` is not a file URL. Tests run from the web package.
const SAMPLE_TEXT = readFileSync(join(process.cwd(), "public/samples/obsidian-library-linker.graph.json"), "utf8");

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

afterEach(() => cleanup());

const dropBoth = async () => {
  const sample = await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
  // A second dropped file with a name the sample's search would also match.
  const other = await importGraphFile({
    name: "other.graph.json",
    text: JSON.stringify({ nodes: [{ id: "x1", label: "BibleTextFetcher twin" }], links: [] }),
  });
  return { sample, other };
};

describe("PathComposer picks (#262)", () => {
  it("groups the picks In the Scene and In the source, and searches only the bound file's Dataset", async () => {
    const { sample } = await dropBoth();
    const { result } = renderHook(() => useConnectorBindings(sample.sourceId));
    const dataset = useImportedDatasetStore.getState().datasets.get(sample.sourceId)!;
    // One drawn node that matches; the rest of the hits come from the file.
    const drawnNode = [...dataset.index.nodes.values()].find((node) => node.label === "BibleTextFetcher.ts")!;
    const drawn: LocalEntity[] = [{ id: String(drawnNode.id), label: "BibleTextFetcher.ts" }];

    render(
      <Command>
        <PathComposer
          sourceId={sample.sourceId}
          sourceName={sample.sourceName}
          connectorId={sample.connectorId as never}
          localEntities={drawn}
          connectorSearch={result.current.entityResolve}
          onExit={vi.fn()}
          onClose={vi.fn()}
        />
      </Command>
    );

    fireEvent.change(screen.getByPlaceholderText(/From entity/), { target: { value: "BibleText" } });

    const sceneHeading = await screen.findByText("In the Scene");
    const sourceHeading = await screen.findByText("In obsidian-library-linker");
    expect(within(sceneHeading.parentElement!).getByText("BibleTextFetcher.ts")).toBeTruthy();
    const sourceGroup = sourceHeading.parentElement!;
    await waitFor(() => expect(within(sourceGroup).getByText("BibleTextFetcher")).toBeTruthy());

    // Every source pick is the bound file's; the other dropped file's "BibleTextFetcher twin" is not offered.
    expect(screen.queryByText("BibleTextFetcher twin")).toBeNull();
    expect(sourceGroup.textContent).not.toContain("in other");
    // The drawn node is not offered twice.
    expect(within(sourceGroup).queryByText("BibleTextFetcher.ts")).toBeNull();
  });

  it("the bound search alone finds the other file's node only from that file", async () => {
    const { sample, other } = await dropBoth();
    const search = (sourceId: string) =>
      renderHook(() => useConnectorBindings(sourceId)).result.current.entityResolve!({
        query: "BibleTextFetcher",
        signal: new AbortController().signal,
      });
    const fromSample = await search(sample.sourceId);
    const fromOther = await search(other.sourceId);
    expect(fromSample.map((hit) => hit.label)).toContain("BibleTextFetcher");
    expect(fromSample.map((hit) => hit.label)).not.toContain("BibleTextFetcher twin");
    expect(fromOther.map((hit) => hit.label)).toEqual(["BibleTextFetcher twin"]);
  });

  it("orders the groups Scene first, keeping each pick's place for the keys", () => {
    const picks: EntityPick[] = [
      { id: "a", label: "A", origin: "graph" },
      { id: "b", label: "B", origin: "connector" },
      { id: "c", label: "C", origin: "connector" },
    ];
    expect(groupPathCandidates(picks, "Mathlib")).toEqual([
      { heading: "In the Scene", picks: [{ pick: picks[0], index: 0 }] },
      { heading: "In Mathlib", picks: [{ pick: picks[1], index: 1 }, { pick: picks[2], index: 2 }] },
    ]);
  });

  it("runs a Scene path when both ends are drawn and joined, else asks the bound source", async () => {
    const { sample } = await dropBoth();
    const host = remoteHostForSource(sample, "path");
    const ends = {
      from: [{ id: "n1", label: "One", origin: "graph" as const }],
      to: [{ id: "n2", label: "Two", origin: "graph" as const }],
    };
    expect(pathCommandForEnds(ends, { sceneRoute: () => true }, host)).toMatchObject({
      where: "scene",
      command: { family: "traversal", kind: "applyEffect", source: { kind: "path" } },
    });
    expect(pathCommandForEnds(ends, { sceneRoute: () => false }, host)).toMatchObject({
      where: "source",
      command: { family: "remote", proposal: { plan: { sourceId: sample.sourceId, operation: { kind: "path" } } } },
    });
    // An end from the source is never drawn: the source finds the route.
    expect(
      pathCommandForEnds({ ...ends, to: [{ id: "n2", label: "Two", origin: "connector" }] }, { sceneRoute: () => true }, host)?.where
    ).toBe("source");
  });
});
