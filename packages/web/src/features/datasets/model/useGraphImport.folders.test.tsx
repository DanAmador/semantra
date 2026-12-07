// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({ bringInVault: vi.fn() }));
vi.mock("@/features/obsidian-connector/vaultSync", () => sync);

import { readDrop, type Dropped, type DroppedFolder } from "./droppedItems";
import { useGraphImport } from "./useGraphImport";

/** A dropped folder the browser gave a handle for, read when the import asks. */
const handleOf = (name: string): DroppedFolder => ({
  name,
  read: () => Promise.resolve({ handle: { kind: "directory", name } as unknown as FileSystemDirectoryHandle }),
});

const synced = (name: string) => ({ kind: "done", datasetId: `ds-${name}`, name, notes: 3, cut: 0, ignored: 0, links: 1, unreadable: [], meaning: true, kept: "saved" });

beforeEach(() => {
  sync.bringInVault.mockReset();
});

describe("useGraphImport importFolders", () => {
  it("brings each folder in as a vault, and says which is being read while it runs", async () => {
    let finish!: (value: unknown) => void;
    sync.bringInVault.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useGraphImport());
    let done!: Promise<void>;
    act(() => {
      done = result.current.importFolders([handleOf("wiki")]);
    });
    expect(result.current.pending).toBe("wiki");
    await vi.waitFor(() => expect(sync.bringInVault).toHaveBeenCalled());
    expect(sync.bringInVault).toHaveBeenCalledWith({ handle: expect.objectContaining({ name: "wiki" }) }, { onProgress: expect.any(Function) });
    await act(async () => {
      finish(synced("wiki"));
      await done;
    });
    expect(result.current.pending).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("shows the embed pass's count as the vault's progress, and drops it when the vault is in", async () => {
    let report!: (done: number, total: number) => void;
    let finish!: (value: unknown) => void;
    sync.bringInVault.mockImplementationOnce((_source, options: { onProgress: typeof report }) => {
      report = options.onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    const { result } = renderHook(() => useGraphImport());
    let done!: Promise<void>;
    act(() => {
      done = result.current.importFolders([handleOf("wiki")]);
    });
    await vi.waitFor(() => expect(report).toBeTypeOf("function"));
    act(() => report(2, 10));
    expect(result.current.progress).toBe("Working out what 10 notes are about. 2 of 10.");
    await act(async () => {
      finish(synced("wiki"));
      await done;
    });
    expect(result.current.progress).toBeNull();
  });

  it("keeps going past a folder that fails, and says why each failed", async () => {
    sync.bringInVault
      .mockRejectedValueOnce(new Error("No notes were found in empty."))
      .mockResolvedValueOnce(synced("wiki"))
      .mockRejectedValueOnce(new Error("No notes were found in void."));
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([handleOf("empty"), handleOf("wiki"), handleOf("void")]);
    });
    expect(sync.bringInVault).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBe("No notes were found in empty. No notes were found in void.");
    expect(result.current.pending).toBeNull();
  });

  it("walks a dropped folder inside the import, so the status shows while it is read and says when it cannot be", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    let finishListing!: () => void;
    // Safari and Firefox: no handle, an entry tree whose root cannot be listed (once the import asks).
    const root = {
      isFile: false,
      isDirectory: true,
      name: "locked",
      createReader: () => ({
        readEntries: (_done: unknown, fail: (error: Error) => void) => {
          finishListing = () => fail(new Error("NotReadableError"));
        },
      }),
    };
    const { result } = renderHook(() => useGraphImport());
    let delivered!: Promise<unknown>;
    const transfer = { files: [], items: [{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }] };
    readDrop(transfer as unknown as DataTransfer, (dropped: Dropped) => {
      delivered = result.current.importDropped(dropped);
    });
    await vi.waitFor(() => expect(result.current.pending).toBe("locked"));
    await vi.waitFor(() => expect(finishListing).toBeTypeOf("function"));
    await act(async () => {
      finishListing();
      await delivered;
    });
    expect(result.current.pending).toBeNull();
    expect(result.current.error).toBe("locked could not be read. Check that this browser may open it, then drop it again.");
    expect(sync.bringInVault).not.toHaveBeenCalled();
    await new Promise((settle) => setTimeout(settle, 0));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("says, as a note and not a failure, what a dropped folder left out, could not read or could not keep", async () => {
    sync.bringInVault.mockResolvedValueOnce({
      ...synced("repo"),
      cut: 2500,
      ignored: 3,
      unreadable: ["locked/"],
      kept: "failed",
      lost: "folder",
    });
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([handleOf("repo")]);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.note).toBe(
      [
        "Could not read this file or folder: locked/.",
        "2,500 more files were left out: a folder this size is cut at 10,000.",
        "3 folders and files were left out by the folder's .gitignore.",
        "This vault could not be remembered on this computer. Refresh will ask you to pick it again, and that pick refreshes it.",
      ].join(" "),
    );
    // The next import starts with no note, and one that leaves nothing out leaves none.
    sync.bringInVault.mockResolvedValueOnce(synced("wiki"));
    await act(async () => {
      await result.current.importFolders([handleOf("wiki")]);
    });
    expect(result.current.note).toBeNull();
  });

  it("keeps the note of a folder that came in beside the failure of one that did not", async () => {
    sync.bringInVault.mockResolvedValueOnce({ ...synced("repo"), ignored: 1 }).mockRejectedValueOnce(new Error("No notes were found in void."));
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([handleOf("repo"), handleOf("void")]);
    });
    expect(result.current.note).toBe("1 folder or file was left out by the folder's .gitignore.");
    expect(result.current.error).toBe("No notes were found in void.");
    act(() => result.current.clearNote());
    expect(result.current.note).toBeNull();
  });

  it("does nothing for no folders", async () => {
    const { result } = renderHook(() => useGraphImport());
    await act(async () => {
      await result.current.importFolders([]);
    });
    expect(sync.bringInVault).not.toHaveBeenCalled();
  });

  it("imports a drop of files and folders as ONE import, and says every failure of it together", async () => {
    sync.bringInVault.mockRejectedValue(new Error("No notes were found in wiki."));
    const { result } = renderHook(() => useGraphImport());
    let imported: unknown[] = [];
    await act(async () => {
      imported = await result.current.importDropped({
        files: [new File(["{ not json"], "broken.json", { type: "application/json" })],
        folders: [handleOf("wiki")],
      });
    });
    expect(imported).toEqual([]);
    expect(sync.bringInVault).toHaveBeenCalledTimes(1);
    expect(result.current.error).toMatch(/broken\.json/);
    expect(result.current.error).toMatch(/No notes were found in wiki\./);
    expect(result.current.pending).toBeNull();
  });
});
