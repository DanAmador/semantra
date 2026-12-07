// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({ bringInVault: vi.fn() }));
vi.mock("@/features/obsidian-connector/vaultSync", () => sync);
const files = vi.hoisted(() => ({ importGraphFromFile: vi.fn(), importGraphFromFiles: vi.fn() }));
vi.mock("./importGraph", () => files);
const samples = vi.hoisted(() => ({ importSampleGraph: vi.fn() }));
vi.mock("./sampleGraphs", async (actual) => ({ ...(await actual<typeof import("./sampleGraphs")>()), ...samples }));

import type { DroppedFolder } from "./droppedItems";
import { GRAPHIFY_SAMPLE } from "./sampleGraphs";
import { useGraphImport } from "./useGraphImport";

import { IMPORTS_SOURCE_ID, useLocalJobStore, type LocalJob } from "@/shared/jobs/useLocalJobStore";

const handleOf = (name: string): DroppedFolder => ({
  name,
  read: () => Promise.resolve({ handle: { kind: "directory", name } as unknown as FileSystemDirectoryHandle }),
});

const synced = (name: string) => ({ kind: "done", datasetId: `ds-${name}`, name, notes: 3, cut: 0, ignored: 0, links: 1, unreadable: [], meaning: true, kept: "saved" });

const graph = (name: string, nodeCount: number) => ({ sourceId: `src-${name}`, sourceName: name, kindLabel: "Graph", nodeCount, linkCount: 1, connectorId: "imported" });

/** The import jobs, oldest first. */
const importJobs = (): LocalJob[] =>
  Object.values(useLocalJobStore.getState().jobs).filter((job) => job.type === "import");
const onlyJob = (): LocalJob => {
  const jobs = importJobs();
  expect(jobs).toHaveLength(1);
  return jobs[0]!;
};

beforeEach(() => {
  sync.bringInVault.mockReset();
  files.importGraphFromFile.mockReset();
  files.importGraphFromFiles.mockReset();
  samples.importSampleGraph.mockReset();
  useLocalJobStore.getState().clearAll();
});

describe("useGraphImport runs every import as an app-level job (070)", () => {
  it("starts the job the moment a folder drop is taken, before the folder is read, and reports the embed pass into it", async () => {
    let readFolder!: () => void;
    const folder: DroppedFolder = {
      name: "wiki",
      read: () => new Promise((resolve) => (readFolder = () => resolve({ handle: { kind: "directory", name: "wiki" } as unknown as FileSystemDirectoryHandle }))),
    };
    let report!: (done: number, total: number) => void;
    let finish!: (value: unknown) => void;
    sync.bringInVault.mockImplementationOnce((_source, options: { onProgress: typeof report }) => {
      report = options.onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    const { result } = renderHook(() => useGraphImport());
    let done!: Promise<void>;
    act(() => {
      done = result.current.importFolders([folder]);
    });
    // Running at once, under the imports' source, with the folder's name.
    expect(onlyJob()).toMatchObject({ type: "import", label: "wiki", status: "running", scope: { kind: "source", sourceId: IMPORTS_SOURCE_ID } });

    act(() => readFolder());
    await vi.waitFor(() => expect(report).toBeTypeOf("function"));
    act(() => report(2, 10));
    expect(onlyJob().progress).toEqual({ completed: 2, total: 10, message: "Working out what 10 notes are about. 2 of 10." });

    await act(async () => {
      finish(synced("wiki"));
      await done;
    });
    expect(onlyJob()).toMatchObject({ status: "succeeded", result: { datasetsCount: 1 } });
    expect(onlyJob().note).toBeUndefined();
  });

  it("finishes with the note of what a folder left out", async () => {
    sync.bringInVault.mockResolvedValueOnce({ ...synced("repo"), ignored: 1 });
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([handleOf("repo")]);
    });
    expect(onlyJob()).toMatchObject({
      status: "succeeded",
      result: { datasetsCount: 1 },
      note: "1 folder or file was left out by the folder's .gitignore.",
    });
  });

  it("fails with every failure joined, keeping the note of a folder that did come in", async () => {
    sync.bringInVault
      .mockRejectedValueOnce(new Error("No notes were found in empty."))
      .mockResolvedValueOnce({ ...synced("repo"), ignored: 1 })
      .mockRejectedValueOnce(new Error("No notes were found in void."));
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([handleOf("empty"), handleOf("repo"), handleOf("void")]);
    });
    expect(onlyJob()).toMatchObject({
      type: "import",
      label: "3 folders",
      status: "failed",
      error: { message: "No notes were found in empty. No notes were found in void." },
      note: "1 folder or file was left out by the folder's .gitignore.",
    });
  });

  it("finishes a file drop with its Datasets and their nodes", async () => {
    files.importGraphFromFiles.mockResolvedValueOnce([graph("a", 10), graph("b", 32)]);
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importDropped({ files: [new File(["{}"], "a.json"), new File(["{}"], "b.json")], folders: [] });
    });
    expect(onlyJob()).toMatchObject({ label: "2 files", status: "succeeded", result: { datasetsCount: 2, nodesCount: 42 } });
  });

  it("fails a file that cannot be imported, with its error", async () => {
    files.importGraphFromFile.mockRejectedValueOnce(new Error("Couldn't import \"broken.json\". It is not JSON."));
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFiles([new File(["{"], "broken.json")]);
    });
    expect(onlyJob()).toMatchObject({ label: "broken.json", status: "failed", error: { message: "Couldn't import \"broken.json\". It is not JSON." } });
  });

  it("runs a sample as an import job too", async () => {
    samples.importSampleGraph.mockResolvedValueOnce(graph("sample", 7));
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importSample();
    });
    expect(onlyJob()).toMatchObject({ label: GRAPHIFY_SAMPLE.buttonLabel, status: "succeeded", result: { datasetsCount: 1, nodesCount: 7 } });
  });

  it("starts no second job while one import runs", async () => {
    let finish!: (value: unknown) => void;
    sync.bringInVault.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useGraphImport());
    let done!: Promise<void>;
    act(() => {
      done = result.current.importFolders([handleOf("wiki")]);
    });
    await act(async () => {
      await result.current.importFolders([handleOf("other")]);
    });
    expect(importJobs()).toHaveLength(1);
    await act(async () => {
      finish(synced("wiki"));
      await done;
    });
  });
});
