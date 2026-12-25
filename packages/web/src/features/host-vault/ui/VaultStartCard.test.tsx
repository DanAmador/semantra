// @vitest-environment jsdom
import type { VaultIndexSnapshot } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleHostCommand, showWholeVault } from "../hostCommands";
import { forgetHostVault, presentHostVaultDatasetId, startHostVaultSync } from "../hostVaultSync";

import { VAULT_START_COPY, VaultStartCard } from "./VaultStartCard";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

vi.mock("../hostCommands", () => ({
  handleHostCommand: vi.fn(async () => undefined),
  showWholeVault: vi.fn(async () => undefined),
}));

const makeSnapshot = (...paths: string[]): VaultIndexSnapshot => ({
  name: "Notes",
  notes: paths.map((path, at) => ({
    path,
    text: `# ${path}`,
    modified: 1,
    size: 10,
    refs: at === 0 ? [] : [{ kind: "link" as const, target: paths[0]! }],
    tags: [],
  })),
});

describe("VaultStartCard (semantra/ui-audit/327)", () => {
  let stopSync: (() => void) | null = null;
  let undoHost: (() => void) | null = null;

  const setupHost = (initialVault: VaultIndexSnapshot | null, initialNote: string | null) => {
    const vault = createHostValue<VaultIndexSnapshot | null>(initialVault);
    const activeNote = createHostValue<string | null>(initialNote);
    const host: HostPort = { ...browserHost, kind: "obsidian", vault, activeNote };
    undoHost = setHost(host);
    stopSync = startHostVaultSync(host);
    return { vault, activeNote };
  };

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    useCommandPaletteStore.setState({ isOpen: false });
    forgetHostVault();
  });

  afterEach(() => {
    stopSync?.();
    stopSync = null;
    undoHost?.();
    undoHost = null;
    cleanup();
    forgetHostVault();
    vi.clearAllMocks();
  });

  it("with no note open, makes Show all N notes the enabled primary button once the vault is read", async () => {
    const { vault } = setupHost(null, null);

    render(<VaultStartCard />);
    expect(screen.getByText(VAULT_START_COPY.reading)).toBeTruthy();

    act(() => vault.set(makeSnapshot("a.md", "b.md", "c.md")));
    await waitFor(() => expect(presentHostVaultDatasetId()).not.toBeNull());

    expect(screen.getByText("Nothing is drawn until you pick.")).toBeTruthy();
    expect(screen.getByText("Or open a note, or drag notes and folders here.")).toBeTruthy();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain("Show all 3 notes");
    expect(buttons[1].textContent).toContain("Search notes");
    expect(buttons[0].hasAttribute("disabled")).toBe(false);
    expect(buttons[1].hasAttribute("disabled")).toBe(false);

    fireEvent.click(buttons[0]);
    expect(showWholeVault).toHaveBeenCalledTimes(1);
  });

  it("with a note open, keeps the open-note primary button, outline search, and ghost whole-vault button", async () => {
    setupHost(makeSnapshot("People/Ada.md", "b.md"), "People/Ada.md");

    render(<VaultStartCard />);
    await waitFor(() => expect(presentHostVaultDatasetId()).not.toBeNull());

    expect(screen.getByText("Nothing is drawn yet, so Semantra stays quick on a big vault.")).toBeTruthy();
    expect(screen.getByText("Or drag notes and folders here from the file list.")).toBeTruthy();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    expect(buttons[0].textContent).toContain("Show Ada and its links");
    expect(buttons[1].textContent).toContain("Search notes");
    expect(buttons[2].textContent).toContain("Show the whole vault · 2 notes");
    for (const button of buttons) expect(button.hasAttribute("disabled")).toBe(false);

    fireEvent.click(buttons[0]);
    expect(handleHostCommand).toHaveBeenCalledWith({ kind: "local-view", path: "People/Ada.md", depth: 1 });
  });

  it("switches the primary button from Show all N notes to the open note as soon as one opens", async () => {
    const { activeNote } = setupHost(makeSnapshot("Alpha.md", "Beta.md"), null);

    render(<VaultStartCard />);
    await waitFor(() => expect(presentHostVaultDatasetId()).not.toBeNull());

    const before = screen.getAllByRole("button");
    expect(before).toHaveLength(2);
    expect(before[0].textContent).toContain("Show all 2 notes");
    expect(before[0].hasAttribute("disabled")).toBe(false);

    act(() => activeNote.set("Alpha.md"));

    const after = screen.getAllByRole("button");
    expect(after).toHaveLength(3);
    expect(after[0].textContent).toContain("Show Alpha and its links");
    expect(after[0].hasAttribute("disabled")).toBe(false);
  });
});
