// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two errors as `vaultSync` writes them. The real module pulls in the embed Worker and the
 * import path; the pane only needs the classes to tell them apart and their messages to show.
 */
const sync = vi.hoisted(() => {
  class VaultHasNoNotes extends Error {
    constructor(readonly vault: string) {
      super(`No notes were found in ${vault || "that folder"}.`);
      this.name = "VaultHasNoNotes";
    }
  }
  class VaultUnreachable extends Error {
    constructor(readonly vault: string) {
      super(`${vault || "That folder"} could not be read. It may have been moved or deleted.`);
      this.name = "VaultUnreachable";
    }
  }
  return { bringInVault: vi.fn(), refreshVault: vi.fn(), VaultHasNoNotes, VaultUnreachable };
});
vi.mock("../vaultSync", () => sync);

const directory = vi.hoisted(() => ({
  vaultPickingSupported: vi.fn(),
  pickVault: vi.fn(),
  readPickedFiles: vi.fn(),
}));
vi.mock("../vaultDirectory", () => directory);

const dataset = vi.hoisted(() => ({ isObsidianDataset: vi.fn(), readVaultBundle: vi.fn() }));
vi.mock("../obsidianDataset", () => dataset);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { OBSIDIAN_COPY } from "../obsidianCopy";
import type { VaultSynced } from "../vaultSync";

import { ObsidianConnectPane } from "./ObsidianConnectPane";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { ConnectorEntry } from "@/entities/query/model/connectorEntries";

const ENTRY = {
  id: "obsidian",
  name: "Obsidian",
  kind: "official",
  takes: { kind: "connect" },
  working: { by: "fetching", connectorId: "imported" },
} satisfies ConnectorEntry;

const HANDLE = { kind: "directory", name: "Second Brain" } as unknown as FileSystemDirectoryHandle;

const synced = (over: Partial<VaultSynced> = {}): VaultSynced => ({
  kind: "done",
  datasetId: "imported-vault-1",
  name: "Second Brain",
  notes: 214,
  cut: 0,
  ignored: 0,
  links: 1030,
  unreadable: [],
  meaning: true,
  kept: "saved",
  ...over,
});

/** A promise the test settles when it chooses, so the pane can be looked at mid-run. */
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

const renderPane = () => render(<ObsidianConnectPane entry={ENTRY} />);

const pickButton = () => screen.getByRole("button", { name: OBSIDIAN_COPY.pick });

/** Two Datasets in the Scene: a vault, and something else that is not one. */
const twoDatasets = () => {
  useImportedDatasetStore.getState().add({ id: "imported-vault-1", name: "Vault · Second Brain" } as never);
  useImportedDatasetStore.getState().add({ id: "imported-csv-2", name: "people.csv" } as never);
  dataset.isObsidianDataset.mockImplementation((id: string) => id === "imported-vault-1");
  dataset.readVaultBundle.mockImplementation((id: string) =>
    id === "imported-vault-1" ? { vault: { name: "Second Brain" } } : undefined,
  );
};

describe("ObsidianConnectPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    directory.vaultPickingSupported.mockReturnValue(true);
    directory.pickVault.mockResolvedValue(HANDLE);
    dataset.isObsidianDataset.mockReturnValue(false);
    dataset.readVaultBundle.mockReturnValue(undefined);
    useImportedDatasetStore.getState().clear();
  });
  afterEach(cleanup);

  it("says what it does with the folder, and promises only what is true", () => {
    renderPane();
    expect(
      screen.getByText(
        "Pick the folder of your Obsidian vault. Its notes are read in this browser, and the vault is never written to.",
      ),
    ).toBeTruthy();
    // A signed-in Save keeps a Dataset's files in the cloud, a vault's included: no claim they stay here.
    expect(OBSIDIAN_COPY.lead).not.toMatch(/not sent anywhere/);
  });

  it("picks a vault and brings it in with its handle, says what it found and toasts", async () => {
    sync.bringInVault.mockResolvedValue(synced());
    renderPane();
    fireEvent.click(pickButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Second Brain is in the Scene"));
    expect(directory.pickVault).toHaveBeenCalledTimes(1);
    expect(sync.bringInVault).toHaveBeenCalledWith({ handle: HANDLE }, expect.objectContaining({ onProgress: expect.any(Function) }));
    // The top button makes or matches a Dataset by its folder: it is never FOR a Dataset.
    expect(sync.bringInVault.mock.calls[0]![1]).not.toHaveProperty("into");
    expect(screen.getByText("Second Brain has 214 notes and 1,030 links.")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("counts one note and no links in words that agree with them", async () => {
    sync.bringInVault.mockResolvedValue(synced({ notes: 1, links: 0 }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("Second Brain has 1 note and 0 links.")).toBeTruthy();
  });

  it("counts the files a vault lists beside its notes", async () => {
    sync.bringInVault.mockResolvedValue(synced({ notes: 214, links: 1030, files: 12 }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("Second Brain has 214 notes, 1,030 links and 12 files.")).toBeTruthy();
  });

  it("says a folder of files and no notes has files and no notes, not that it has 0 notes", async () => {
    sync.bringInVault.mockResolvedValue(synced({ notes: 0, links: 0, files: 1, meaning: false }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("Second Brain has 1 file and no notes.")).toBeTruthy();
    expect(screen.queryByText(/0 notes/)).toBeNull();
    // Nothing to work out the meaning of: that is no failure to report.
    expect(screen.queryByText(OBSIDIAN_COPY.noMeaning)).toBeNull();
  });

  it("goes back to idle and says nothing when the person cancels the picker", async () => {
    directory.pickVault.mockRejectedValue(new DOMException("The user aborted a request.", "AbortError"));
    renderPane();
    fireEvent.click(pickButton());
    await waitFor(() => expect((pickButton() as HTMLButtonElement).disabled).toBe(false));
    expect(sync.bringInVault).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows the reading line, then the embed progress, then takes it down", async () => {
    const run = deferred<VaultSynced>();
    let progress!: (done: number, total: number) => void;
    sync.bringInVault.mockImplementation((_source: unknown, options: { onProgress: typeof progress }) => {
      progress = options.onProgress;
      return run.promise;
    });
    renderPane();
    fireEvent.click(pickButton());
    expect((await screen.findByRole("status")).textContent).toBe(OBSIDIAN_COPY.reading);
    act(() => progress(3, 27));
    expect(screen.getByRole("status").textContent).toBe("Working out what 27 notes are about. 3 of 27.");
    act(() => progress(0, 1));
    expect(screen.getByRole("status").textContent).toBe("Working out what 1 note is about. 0 of 1.");
    await act(async () => run.resolve(synced()));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("disables every button while a run is going", async () => {
    twoDatasets();
    const run = deferred<VaultSynced>();
    sync.bringInVault.mockReturnValue(run.promise);
    renderPane();
    fireEvent.click(pickButton());
    await screen.findByRole("status");
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of buttons) expect(button.disabled).toBe(true);
    await act(async () => run.resolve(synced()));
    for (const button of screen.getAllByRole("button") as HTMLButtonElement[]) expect(button.disabled).toBe(false);
  });

  it("disables the pick button while the picker is open, without a working line", async () => {
    const picking = deferred<FileSystemDirectoryHandle>();
    directory.pickVault.mockReturnValue(picking.promise);
    renderPane();
    fireEvent.click(pickButton());
    expect((pickButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => picking.reject(new DOMException("cancelled", "AbortError")));
    expect((pickButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a vault with no notes as an alert, with the working line gone", async () => {
    sync.bringInVault.mockRejectedValue(new sync.VaultHasNoNotes("Second Brain"));
    renderPane();
    fireEvent.click(pickButton());
    expect((await screen.findByRole("alert")).textContent).toContain("No notes were found in Second Brain.");
    expect(screen.queryByRole("status")).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("words a just-picked folder that cannot be listed as a folder to check, not one that was moved", async () => {
    sync.bringInVault.mockRejectedValue(new sync.VaultUnreachable("Second Brain"));
    renderPane();
    fireEvent.click(pickButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Second Brain could not be read. Check that this browser may open it, then pick it again.");
    expect(alert.textContent).not.toMatch(/moved or deleted/);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says the vault could not be read, with the reason, for anything else", async () => {
    sync.bringInVault.mockRejectedValue(new Error("Quota exceeded."));
    renderPane();
    fireEvent.click(pickButton());
    expect((await screen.findByRole("alert")).textContent).toBe("The vault could not be read. Quota exceeded.");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says the vault could not be read when the failure has no message", async () => {
    sync.bringInVault.mockRejectedValue("nope");
    renderPane();
    fireEvent.click(pickButton());
    expect((await screen.findByRole("alert")).textContent).toBe(OBSIDIAN_COPY.failed);
  });

  it("says when Similar is not offered, and that the graph is all there", async () => {
    sync.bringInVault.mockResolvedValue(synced({ meaning: false }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText(OBSIDIAN_COPY.noMeaning)).toBeTruthy();
    expect(OBSIDIAN_COPY.noMeaning).toMatch(/Similar is not offered/);
  });

  it("says nothing of meaning when the vault has it", async () => {
    sync.bringInVault.mockResolvedValue(synced());
    renderPane();
    fireEvent.click(pickButton());
    await screen.findByText(/has 214 notes/);
    expect(screen.queryByText(OBSIDIAN_COPY.noMeaning)).toBeNull();
  });

  it("says when the folder could not be remembered, and what the next Refresh will do", async () => {
    sync.bringInVault.mockResolvedValue(synced({ kept: "failed", lost: "folder" }));
    renderPane();
    fireEvent.click(pickButton());
    expect(
      await screen.findByText(
        "This vault could not be remembered on this computer. Refresh will ask you to pick it again, and that pick refreshes it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(OBSIDIAN_COPY.vectorsNotKept)).toBeNull();
  });

  it("says only the meaning will be worked out again when only the vectors could not be kept", async () => {
    sync.bringInVault.mockResolvedValue(synced({ kept: "failed", lost: "meaning" }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText(OBSIDIAN_COPY.vectorsNotKept)).toBeTruthy();
    expect(screen.queryByText(OBSIDIAN_COPY.notKept)).toBeNull();
  });

  it("names what could not be read, folders included", async () => {
    sync.bringInVault.mockResolvedValue(synced({ unreadable: ["Archive/", "Daily/2026-10-01.md"] }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("Could not read these files or folders: Archive/, Daily/2026-10-01.md.")).toBeTruthy();
  });

  it("says how many files the 10,000 cap left out", async () => {
    sync.bringInVault.mockResolvedValue(synced({ cut: 2500 }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("2,500 more files were left out: a folder this size is cut at 10,000.")).toBeTruthy();
  });

  it("says how many folders and files the folder's .gitignore left out", async () => {
    sync.bringInVault.mockResolvedValue(synced({ ignored: 3 }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("3 folders and files were left out by the folder's .gitignore.")).toBeTruthy();
  });

  it("says nothing of the cap when no file was left out", async () => {
    sync.bringInVault.mockResolvedValue(synced());
    const { container } = renderPane();
    fireEvent.click(pickButton());
    await screen.findByText(/has 214 notes/);
    expect(container.querySelector("[data-obsidian-cut]")).toBeNull();
  });

  it("names one unreadable entry in the singular", async () => {
    sync.bringInVault.mockResolvedValue(synced({ unreadable: ["Archive/"] }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText("Could not read this file or folder: Archive/.")).toBeTruthy();
  });

  it("cuts a long unreadable list to the first few and how many more", async () => {
    const unreadable = Array.from({ length: 12 }, (_, i) => `Notes/${String(i).padStart(2, "0")}.md`);
    sync.bringInVault.mockResolvedValue(synced({ unreadable }));
    renderPane();
    fireEvent.click(pickButton());
    expect(
      await screen.findByText(
        "Could not read these files or folders: Notes/00.md, Notes/01.md, Notes/02.md, Notes/03.md, Notes/04.md and 7 more.",
      ),
    ).toBeTruthy();
  });

  it("says one more in agreement with it", async () => {
    const unreadable = Array.from({ length: 6 }, (_, i) => `n${i}.md`);
    sync.bringInVault.mockResolvedValue(synced({ unreadable }));
    renderPane();
    fireEvent.click(pickButton());
    expect(await screen.findByText(/n4\.md and 1 more\.$/)).toBeTruthy();
  });

  describe("where the browser cannot keep a folder", () => {
    beforeEach(() => directory.vaultPickingSupported.mockReturnValue(false));

    it("picks through a folder input, offers no Refresh and says why", () => {
      twoDatasets();
      const { container } = renderPane();
      const input = container.querySelector<HTMLInputElement>('input[type="file"]');
      expect(input).not.toBeNull();
      expect(input!.hasAttribute("webkitdirectory")).toBe(true);
      expect(input!.multiple).toBe(true);
      expect(
        screen.getByText("This browser cannot keep a folder, so there is no Refresh. Picking a vault again from its row refreshes it."),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Refresh/ })).toBeNull();

      const click = vi.spyOn(input!, "click");
      fireEvent.click(pickButton());
      expect(click).toHaveBeenCalledTimes(1);
      expect(directory.pickVault).not.toHaveBeenCalled();
    });

    it("reads the picked files, brings them in, and lets the same folder be picked again", async () => {
      const picked = { name: "Second Brain", files: [], unreadable: [] };
      directory.readPickedFiles.mockResolvedValue(picked);
      sync.bringInVault.mockResolvedValue(synced({ kept: "not-kept" }));
      const { container } = renderPane();
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File(["# Hello"], "Hello.md", { type: "text/markdown" });
      fireEvent.change(input, { target: { files: [file] } });

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Second Brain is in the Scene"));
      expect(directory.readPickedFiles).toHaveBeenCalledWith([file]);
      expect(sync.bringInVault).toHaveBeenCalledWith({ picked }, expect.objectContaining({ onProgress: expect.any(Function) }));
      expect(input.value).toBe("");
      // A plain pick is never kept, and the line about it is already in the pane.
      expect(screen.queryByText(OBSIDIAN_COPY.notKept)).toBeNull();
    });

    it("offers each vault's row a pick that refreshes that Dataset from the folder input", async () => {
      twoDatasets();
      const picked = { name: "Second Brain", files: [], unreadable: [] };
      directory.readPickedFiles.mockResolvedValue(picked);
      sync.bringInVault.mockResolvedValue(synced({ kept: "not-kept" }));
      const { container } = renderPane();
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const click = vi.spyOn(input, "click");
      fireEvent.click(screen.getByRole("button", { name: "Pick the vault again to refresh Vault · Second Brain" }));
      expect(click).toHaveBeenCalledTimes(1);
      fireEvent.change(input, { target: { files: [new File(["# A"], "A.md")] } });
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Second Brain is up to date"));
      expect(sync.bringInVault).toHaveBeenCalledWith({ picked }, expect.objectContaining({ into: "imported-vault-1" }));
    });

    it("forgets a row's pick that was cancelled, so the top button brings a vault in fresh", async () => {
      twoDatasets();
      directory.readPickedFiles.mockResolvedValue({ name: "Other", files: [], unreadable: [] });
      sync.bringInVault.mockResolvedValue(synced({ name: "Other", kept: "not-kept" }));
      const { container } = renderPane();
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      vi.spyOn(input, "click").mockImplementation(() => {});
      // The row's pick is cancelled: no change event ever comes.
      fireEvent.click(screen.getByRole("button", { name: "Pick the vault again to refresh Vault · Second Brain" }));
      fireEvent.click(pickButton());
      fireEvent.change(input, { target: { files: [new File(["# A"], "A.md")] } });
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Other is in the Scene"));
      expect(sync.bringInVault.mock.calls[0]![1]).not.toHaveProperty("into");
    });

    it("does nothing when the input hands over no files", () => {
      const { container } = renderPane();
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [] } });
      expect(directory.readPickedFiles).not.toHaveBeenCalled();
      expect(sync.bringInVault).not.toHaveBeenCalled();
    });
  });

  it("has no folder input where the browser can keep a folder", () => {
    const { container } = renderPane();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByText(OBSIDIAN_COPY.cannotKeep)).toBeNull();
  });

  describe("in the Scene", () => {
    beforeEach(twoDatasets);

    it("lists only the Obsidian Datasets, each with Refresh", () => {
      renderPane();
      expect(screen.getByText(OBSIDIAN_COPY.inScene)).toBeTruthy();
      expect(screen.getByText("Vault · Second Brain")).toBeTruthy();
      expect(screen.queryByText("people.csv")).toBeNull();
      expect(screen.getAllByRole("button", { name: /^Refresh/ })).toHaveLength(1);
    });

    it("draws no section when no vault is in the Scene", () => {
      useImportedDatasetStore.getState().clear();
      renderPane();
      expect(screen.queryByText(OBSIDIAN_COPY.inScene)).toBeNull();
    });

    it("calls refreshVault in the click itself, the gesture a folder re-grant needs, and toasts", async () => {
      sync.refreshVault.mockResolvedValue(synced({ notes: 215 }));
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      // Synchronously: nothing is awaited before it.
      expect(sync.refreshVault).toHaveBeenCalledWith("imported-vault-1", expect.objectContaining({ onProgress: expect.any(Function) }));
      expect(screen.getByRole("status").textContent).toBe("Reading Second Brain again…");
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Second Brain is up to date"));
      expect(screen.getByText("Second Brain has 215 notes and 1,030 links.")).toBeTruthy();
      expect(sync.bringInVault).not.toHaveBeenCalled();
    });

    it("says a vault not remembered here is refreshed by picking it again, and that pick refreshes this Dataset", async () => {
      sync.refreshVault.mockResolvedValue({ kind: "needs-pick" });
      sync.bringInVault.mockResolvedValue(synced());
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Second Brain is not remembered on this computer. Pick the vault again to refresh it.",
      );
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.queryByRole("status")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: OBSIDIAN_COPY.pickAgain }));
      // The pick is in the click too: the picker needs the gesture as much as a re-grant does.
      expect(directory.pickVault).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(sync.bringInVault).toHaveBeenCalledWith({ handle: HANDLE }, expect.objectContaining({ into: "imported-vault-1" })),
      );
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Second Brain is up to date"));
    });

    it("asks to allow reading the folder when permission was not given, as an instruction and not an alert", async () => {
      sync.refreshVault.mockResolvedValue({ kind: "needs-permission" });
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      const said = await screen.findByText(
        "Allow reading the folder to refresh Second Brain. Press Refresh again to be asked.",
      );
      expect(said.getAttribute("role")).toBe("status");
      expect(said.className).toContain("text-foreground");
      expect(said.className).not.toContain("text-destructive");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button", { name: OBSIDIAN_COPY.pickAgain })).toBeNull();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("says a Refresh that failed otherwise could not refresh the vault, never that it could not be read", async () => {
      sync.refreshVault.mockRejectedValue(new Error("does not have the shape Obsidian reads"));
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      const alert = await screen.findByRole("alert");
      expect([...alert.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
        "The vault could not be refreshed. does not have the shape Obsidian reads",
        "Second Brain stays in the Scene as it was.",
      ]);
      expect(alert.textContent).not.toMatch(/could not be read/);
      expect(screen.queryByRole("button", { name: OBSIDIAN_COPY.pickAgain })).toBeNull();
    });

    it("says so without a reason when the Refresh failure has no message", async () => {
      sync.refreshVault.mockRejectedValue("nope");
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      expect((await screen.findByRole("alert")).textContent).toBe(
        "The vault could not be refreshed.Second Brain stays in the Scene as it was.",
      );
    });

    it.each([
      ["unreachable", () => new sync.VaultUnreachable("Second Brain"), "Second Brain could not be read. It may have been moved or deleted."],
      ["emptied", () => new sync.VaultHasNoNotes("Second Brain"), "No notes were found in Second Brain."],
    ])("shows a %s vault's own message on Refresh, says the Dataset is as it was, and offers to pick again", async (_case, error, message) => {
      sync.refreshVault.mockRejectedValue(error());
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(message);
      expect(alert.textContent).toContain(
        "Second Brain stays in the Scene as it was. Pick the vault again to refresh it from the folder you choose.",
      );
      expect(screen.queryByRole("status")).toBeNull();

      sync.bringInVault.mockResolvedValue(synced());
      fireEvent.click(screen.getByRole("button", { name: OBSIDIAN_COPY.pickAgain }));
      await waitFor(() =>
        expect(sync.bringInVault).toHaveBeenCalledWith({ handle: HANDLE }, expect.objectContaining({ into: "imported-vault-1" })),
      );
    });

    it("words a folder picked for a Dataset that cannot be listed as one to check, and keeps offering the pick", async () => {
      sync.refreshVault.mockResolvedValue({ kind: "needs-pick" });
      sync.bringInVault.mockRejectedValue(new sync.VaultUnreachable("Elsewhere"));
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      fireEvent.click(await screen.findByRole("button", { name: OBSIDIAN_COPY.pickAgain }));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toContain(
          "Elsewhere could not be read. Check that this browser may open it, then pick it again.",
        ),
      );
      expect(screen.getByRole("alert").textContent).toContain("Second Brain stays in the Scene as it was.");
      expect(screen.getByRole("button", { name: OBSIDIAN_COPY.pickAgain })).toBeTruthy();
    });

    it("says on Refresh when what the notes are about could not be kept, not that the folder was lost", async () => {
      sync.refreshVault.mockResolvedValue(synced({ kept: "failed", lost: "meaning" }));
      renderPane();
      fireEvent.click(screen.getByRole("button", { name: "Refresh Vault · Second Brain" }));
      expect(await screen.findByText(OBSIDIAN_COPY.vectorsNotKept)).toBeTruthy();
      expect(screen.queryByText(OBSIDIAN_COPY.notKept)).toBeNull();
    });
  });
});

describe("OBSIDIAN_COPY", () => {
  it("has no em dash in anything it says, plural forms included", () => {
    const lines = Object.values(OBSIDIAN_COPY).flatMap((value) =>
      typeof value === "string" ? [value] : Object.values(value as Record<string, string>),
    );
    expect(lines.length).toBeGreaterThan(Object.keys(OBSIDIAN_COPY).length);
    for (const line of lines) expect(line).not.toContain("—");
  });
});
