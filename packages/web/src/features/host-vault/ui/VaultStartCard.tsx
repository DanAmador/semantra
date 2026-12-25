import { FileText, Network, Search } from "lucide-react";
import { useState } from "react";

import { handleHostCommand, showWholeVault } from "../hostCommands";
import { presentHostVaultDatasetId, useHostVaultReady } from "../hostVaultSync";
import { noteName } from "../vaultDrop";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import { getHost, useHostValue } from "@/shared/host/currentHost";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { Button } from "@/shared/ui";

export const VAULT_START_COPY = {
  title: "Pick what to see",
  reading: "Reading your vault…",
  body: "Nothing is drawn yet, so Semantra stays quick on a big vault.",
  noNoteBody: "Nothing is drawn until you pick.",
  openNote: (name: string) => `Show ${name} and its links`,
  search: "Search notes",
  allNotes: (notes: number) => `Show all ${notes.toLocaleString()} ${notes === 1 ? "note" : "notes"}`,
  wholeVault: (notes: number) => `Show the whole vault · ${notes.toLocaleString()} ${notes === 1 ? "note" : "notes"}`,
  dragHint: "Or drag notes and folders here from the file list.",
  noNoteHint: "Or open a note, or drag notes and folders here.",
} as const;

const BUTTON_CLASS = "h-auto min-h-9 w-full justify-start whitespace-normal py-2 text-left [overflow-wrap:anywhere]";

/**
 * The plugin's empty Scene (the vault opens with nothing drawn): what to look at first. The open note
 * with its links (a Local view at depth 1), a search, or the whole vault, which can be slow on a big
 * one. Gone once the Scene has nodes, while the palette is open and while a restore runs.
 */
export const VaultStartCard = () => {
  const host = getHost();
  const activeNote = useHostValue(host.activeNote);
  const snapshot = useHostValue(host.vault);
  useHostVaultReady();
  const ready = presentHostVaultDatasetId() !== null;

  const brain = useGraphStore((s) => s.brain);
  const [hasNodes, setHasNodes] = useState(() => brain.graph.order > 0);
  useGraphEvents({ structuralChange: () => setHasNodes(brain.graph.order > 0) });

  const paletteOpen = useCommandPaletteStore((s) => s.isOpen);
  const restoring = useRestoreProgressStore((s) => s.active);
  const [busy, setBusy] = useState(false);

  const showingLast = useHostShownStore((s) => s.restoring);

  if (hasNodes || paletteOpen || restoring || showingLast) return null;

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    action()
      .catch((error: unknown) => console.error("Semantra: the start card's action failed.", error))
      .finally(() => setBusy(false));
  };
  const disabled = !ready || busy;
  const notes = snapshot?.notes.length ?? 0;

  const body = !ready
    ? VAULT_START_COPY.reading
    : activeNote
      ? VAULT_START_COPY.body
      : VAULT_START_COPY.noNoteBody;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-3">
      <section
        aria-live="polite"
        data-vault-start-card=""
        className="pointer-events-auto max-h-full w-full min-w-0 max-w-sm overflow-y-auto rounded-2xl border border-border bg-card/80 p-4 text-foreground shadow-2xl shadow-black/40 backdrop-blur-xl"
      >
        <h2 className="text-base font-semibold">{VAULT_START_COPY.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{body}</p>
        {/* A narrow pane (Obsidian's sidebar): a button's words wrap, they do not run past the card. */}
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
          {activeNote ? (
            <>
              <Button
                className={BUTTON_CLASS}
                disabled={disabled}
                onClick={() => run(() => handleHostCommand({ kind: "local-view", path: activeNote, depth: 1 }))}
              >
                <FileText />
                <span className="min-w-0">{VAULT_START_COPY.openNote(noteName(activeNote))}</span>
              </Button>
              <Button
                variant="outline"
                className={BUTTON_CLASS}
                disabled={disabled}
                onClick={() => useCommandPaletteStore.getState().open()}
              >
                <Search />
                {VAULT_START_COPY.search}
              </Button>
              <Button variant="ghost" className={BUTTON_CLASS} disabled={disabled} onClick={() => run(showWholeVault)}>
                <Network />
                {VAULT_START_COPY.wholeVault(notes)}
              </Button>
            </>
          ) : (
            <>
              <Button className={BUTTON_CLASS} disabled={disabled} onClick={() => run(showWholeVault)}>
                <Network />
                <span className="min-w-0">{VAULT_START_COPY.allNotes(notes)}</span>
              </Button>
              <Button
                variant="outline"
                className={BUTTON_CLASS}
                disabled={disabled}
                onClick={() => useCommandPaletteStore.getState().open()}
              >
                <Search />
                {VAULT_START_COPY.search}
              </Button>
            </>
          )}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {activeNote ? VAULT_START_COPY.dragHint : VAULT_START_COPY.noNoteHint}
        </p>
      </section>
    </div>
  );
};
