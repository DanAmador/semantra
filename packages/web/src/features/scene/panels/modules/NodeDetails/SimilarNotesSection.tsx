import { Magnet } from "lucide-react";

import { DetailSectionHeader } from "./DetailSectionHeader";

import { useHoverStore } from "@/entities/brain/store";
import { useSimilarNotes } from "@/features/host-vault/similarNotes";
import { openVaultNote, vaultNotePath } from "@/features/host-vault/vaultNodeAction";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { getHost } from "@/shared/host/currentHost";

/**
 * The notes pulled by the Similar notes magnet on `nodeId`, nearest first (ui-audit 361).
 * Shown only while Similar notes is on for this note; goes when the magnet goes.
 */
export const SimilarNotesSection = ({ nodeId }: { nodeId: string }) => {
  const state = useSimilarNotes(nodeId);
  const setHoveredNode = useHoverStore((s) => s.setHoveredNode);
  const clearHovered = useHoverStore((s) => s.clearHovered);

  if (state.status === "inactive") return null;

  const canOpenInHost = Boolean(getHost().openNote);
  const { notes } = state;

  return (
    <section aria-label="Similar notes" className="space-y-2">
      <DetailSectionHeader
        icon={Magnet}
        title={notes.length > 0 ? `Similar notes (${notes.length})` : "Similar notes"}
      />
      {state.status === "reading" && notes.length === 0 ? (
        <p className="text-xs text-muted-foreground">Reading notes…</p>
      ) : notes.length === 0 ? (
        <p className="text-xs text-muted-foreground">No similar notes found.</p>
      ) : (
        <>
          <ol className="flex flex-col gap-1.5">
            {notes.map((note, index) => {
              const showOpen = canOpenInHost && vaultNotePath(note.nodeId) !== null;
              return (
                <li
                  key={note.nodeId}
                  className="flex min-w-0 items-center gap-1.5 rounded-md border border-border/40 bg-muted/40 px-2 py-1 text-sm shadow-sm transition-colors hover:bg-muted/60"
                  onPointerEnter={() => setHoveredNode(note.nodeId)}
                  onPointerLeave={() => clearHovered()}
                >
                  <button
                    type="button"
                    onClick={(event) => {
                      const mode = event.shiftKey || event.metaKey || event.ctrlKey ? "add" : "replace";
                      selectNode(note.nodeId, mode);
                    }}
                    title={note.label}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-sm py-0.5 text-left text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="w-4 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground"
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {note.label}
                    </span>
                  </button>
                  {showOpen ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openVaultNote(note.nodeId, event.nativeEvent);
                      }}
                      title="Cmd or Ctrl click opens a new tab"
                      aria-label={`Open ${note.label}`}
                      className="shrink-0 rounded-md border border-foreground/15 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      Open
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {state.status === "reading" ? (
            <p className="text-xs text-muted-foreground">Still reading notes…</p>
          ) : null}
        </>
      )}
    </section>
  );
};
