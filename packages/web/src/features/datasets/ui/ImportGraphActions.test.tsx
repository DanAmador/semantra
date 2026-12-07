// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { ImportGraphActions, ImportStatus } from "./ImportGraphActions";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { ImportedGraph } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { queryClient } from "@/shared/api/queryClient";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const TINY = JSON.stringify({
  nodes: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }],
  links: [{ source: "a", target: "b", relation: "calls" }],
});

const Harness = ({ showStatus, onImported }: { showStatus?: boolean; onImported?: (g: readonly ImportedGraph[]) => void }) => {
  const importer = useGraphImport();
  return <ImportGraphActions importer={importer} onImported={onImported} showStatus={showStatus} />;
};

const pick = async (file: File) => {
  const input = document.querySelector<HTMLInputElement>("input[data-graph-file-input]")!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

afterEach(cleanup);

describe("ImportGraphActions", () => {
  it("imports a picked file and reports it", async () => {
    const onImported = vi.fn();
    render(<Harness onImported={onImported} />);
    await pick(new File([TINY], "tiny.json", { type: "application/json" }));
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(onImported.mock.calls[0]?.[0]?.[0]).toMatchObject({ sourceName: "tiny", nodeCount: 2 });
    expect(useGraphStore.getState().brain.graph.order).toBe(2);
  });

  it("leaves status to the parent unless asked, so a host showing its own ImportStatus never shows it twice", async () => {
    render(<Harness />);
    await pick(new File(["{ nope"], "broken.json"));
    await vi.waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(0));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows progress and errors inline when asked", async () => {
    render(<Harness showStatus />);
    await pick(new File(["{ nope"], "broken.json"));
    expect((await screen.findByRole("alert")).textContent).toContain('Couldn\'t import "broken.json"');
  });

  // A host such as Obsidian serves no files, so the sample graph's address leads nowhere there.
  it("shows a finished import's note as a status, not an alert, until it is dismissed", () => {
    const clearNote = vi.fn();
    const importer = {
      pending: null,
      progress: null,
      error: null,
      note: "1 folder or file was left out by the folder's .gitignore.",
      clearNote,
    } as unknown as ReturnType<typeof useGraphImport>;
    render(<ImportStatus importer={importer} />);
    expect(screen.getByRole("status").textContent).toContain("1 folder or file was left out by the folder's .gitignore.");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(clearNote).toHaveBeenCalledTimes(1);
  });

  it("gives the sample and the picker a 40px touch floor on a phone, spelled in px (ticket semantra/scene-ux/092)", () => {
    render(<Harness />);
    for (const name of [GRAPHIFY_SAMPLE.buttonLabel, "Import a graph file"]) {
      const { className } = screen.getByRole("button", { name });
      expect(className).toContain("max-sm:min-h-[40px]");
      expect(className).not.toContain("max-sm:min-h-10");
    }
  });

  describe("the sample graph", () => {
    it("is offered in a tab", () => {
      render(<Harness />);
      expect(screen.queryByRole("button", { name: GRAPHIFY_SAMPLE.buttonLabel })).not.toBeNull();
    });

    it("is not offered inside a host, and the file picker still is", () => {
      const undoHost = setHost({ ...browserHost, kind: "obsidian" });
      try {
        render(<Harness />);
        expect(screen.queryByRole("button", { name: GRAPHIFY_SAMPLE.buttonLabel })).toBeNull();
        expect(screen.queryByRole("button", { name: "Import a graph file" })).not.toBeNull();
      } finally {
        undoHost();
      }
    });
  });
});
