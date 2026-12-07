// packages/obsidian-plugin/src/host/dragItems.ts
import type { HostItems } from "../../../web/src/shared/host/hostPort";

import { hasItems, itemsOf, type FileLike } from "./items";

/**
 * What a drag from Obsidian's file explorer carries (plugin spec §10, R16). Obsidian keeps it in the
 * private `app.dragManager.draggable` (`{ type: "file" | "files" | "folder", file?, files? }`); there
 * is no public API for it. The host probes once which way it can read drags and reads only that way:
 * with the drag manager it claims only Obsidian's own drags; without it, `obsidian://open` links in
 * the drag's text (notes only). Pure, so it is tested without Obsidian.
 */
export type DragSupport = "drag-manager" | "uri-only";

export const dragSupport = (app: unknown): DragSupport => {
  try {
    const manager = (app as { dragManager?: unknown }).dragManager;
    // The drag manager must have the field the host reads: a renamed private API falls back to the URI text.
    return typeof manager === "object" && manager !== null && "draggable" in manager ? "drag-manager" : "uri-only";
  } catch {
    return "uri-only";
  }
};

export const draggableOf = (app: unknown): unknown => {
  try {
    return (app as { dragManager?: { draggable?: unknown } }).dragManager?.draggable ?? null;
  } catch {
    return null;
  }
};

export const itemsFromDraggable = (draggable: unknown): HostItems | null => {
  if (typeof draggable !== "object" || draggable === null) return null;
  const { type, file, files } = draggable as { type?: unknown; file?: FileLike; files?: FileLike[] };
  let picked: FileLike[] = [];
  if ((type === "file" || type === "folder") && file) picked = [file];
  else if (type === "files" && Array.isArray(files)) picked = files;
  const items = itemsOf(picked);
  return hasItems(items) ? items : null;
};

/**
 * The fallback: `obsidian://open?vault=…&file=…` lines of this vault. Obsidian leaves `.md` off a
 * note's link, and a note's name may hold a dot ("Meeting 10.24", "Node.js"), so the vault says what
 * each link names: `file.md` when that is a note, else `file` when that is one, else nothing.
 */
export const itemsFromUriText = (text: string, vaultName: string, isNote: (path: string) => boolean): HostItems | null => {
  const notes: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("obsidian://open?")) continue;
    const params = new URLSearchParams(line.slice("obsidian://open?".length));
    const file = params.get("file");
    if (params.get("vault") !== vaultName || !file) continue;
    const note = [`${file}.md`, file].find(isNote);
    if (note && !notes.includes(note)) notes.push(note);
  }
  return notes.length > 0 ? { notes, folders: [] } : null;
};

/** A drag for the console (the probe's check): its type and how many notes and folders, never a path. */
export const dragSummary = (draggable: unknown): { type: string | null; notes: number; folders: number } => {
  const type = typeof draggable === "object" && draggable !== null ? (draggable as { type?: unknown }).type : null;
  const items = itemsFromDraggable(draggable);
  return { type: typeof type === "string" ? type : null, notes: items?.notes.length ?? 0, folders: items?.folders.length ?? 0 };
};

/**
 * During dragover (types only; the data is not readable yet): is this a drag the host can name? A
 * drag that carries files (from Finder) is the Scene's file drop unless Obsidian names it as its own
 * item: through the URI text it never is.
 */
export const canReadDrag = (support: DragSupport, draggable: unknown, types: readonly string[]): boolean => {
  if (support === "drag-manager") return itemsFromDraggable(draggable) !== null;
  return types.includes("text/uri-list") && !types.includes("Files");
};
