// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({ bringInVault: vi.fn() }));
vi.mock("@/features/obsidian-connector/vaultSync", () => sync);

import { AddDataZone } from "./AddDataZone";

import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

const HANDLE = { kind: "directory", name: "wiki" } as unknown as FileSystemDirectoryHandle;

/** A drop of one folder, as Chrome delivers it: `types` has "Files" and the item can name a directory handle. */
const dropFolder = (zone: Element) => {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      types: ["Files"],
      files: [],
      items: [{ kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(HANDLE) }],
    },
  });
  zone.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  sync.bringInVault.mockReset();
  useLocalJobStore.getState().clearAll();
});
afterEach(cleanup);

describe("AddDataZone with a folder", () => {
  it("brings a dropped folder in as a vault, claims the drop, and the jobs popup says what is being read", { timeout: 8000 }, async () => {
    let finish!: (value: unknown) => void;
    sync.bringInVault.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { container } = render(
      <>
        <AddDataZone />
        <JobsPopup />
      </>,
    );
    const event = dropFolder(container.querySelector("[data-add-data-zone]")!);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(sync.bringInVault).toHaveBeenCalledWith({ handle: HANDLE }, { onProgress: expect.any(Function) }));
    // The zone draws no "Importing…" line of its own: the import job's row is the one.
    // The card waits until the import has run two seconds (130).
    expect(screen.queryByRole("status", { name: "Imports" })).toBeNull();
    expect((await screen.findByRole("status", { name: "Imports" }, { timeout: 3500 })).textContent).toContain("wiki");
    expect(screen.queryByText('Importing "wiki"…')).toBeNull();
    await act(async () => finish({ kind: "done" }));
  });

  it("tells why a folder could not be brought in once, in the jobs popup", async () => {
    sync.bringInVault.mockRejectedValue(new Error("No notes were found in wiki."));
    const { container } = render(
      <>
        <AddDataZone />
        <JobsPopup />
      </>,
    );
    dropFolder(container.querySelector("[data-add-data-zone]")!);
    expect((await screen.findByRole("status", { name: "Imports" })).textContent).toContain("No notes were found in wiki.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/No notes were found in wiki\./)).toHaveLength(1);
  });
});
