// packages/core/src/graph/vault/readCanvas.ts
import { topFolder, type AssembledMore } from "./assembleVault";
import type { VaultLink, VaultNode } from "./vaultBundle";

/**
 * One JSON Canvas file (Obsidian's `.canvas`) in the vault bundle (plugin spec §12): the canvas is a
 * node in its folder; a file card is the note it shows (a card on a file that is no readable note
 * is left out); a text, link or group card is a node of its own, `<canvas path>#<card id>`; each card
 * hangs off the canvas by `on_canvas`, and each canvas edge is a `canvas_edge` with its label. Pure.
 * Throws when the text is not JSON: the producers name the file as skipped.
 */

interface CanvasCard {
  id?: unknown;
  type?: unknown;
  text?: unknown;
  file?: unknown;
  url?: unknown;
  label?: unknown;
}

interface CanvasEdge {
  fromNode?: unknown;
  toNode?: unknown;
  label?: unknown;
}

export interface CanvasRead {
  node: VaultNode;
  cards: VaultNode[];
  links: VaultLink[];
}

const firstLine = (text: string): string =>
  (text
    .split("\n")
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0) ?? "Text").slice(0, 80);

export const readCanvas = (file: { path: string; text: string; modified: number }, notes: ReadonlySet<string>): CanvasRead => {
  const json = JSON.parse(file.text) as { nodes?: unknown; edges?: unknown } | null;
  // JSON that is no object (a bare number, null) is no canvas.
  if (typeof json !== "object" || json === null) throw new Error("Not a Canvas file.");
  const group = topFolder(file.path);
  const node: VaultNode = {
    path: file.path,
    label: file.path.slice(file.path.lastIndexOf("/") + 1).replace(/\.canvas$/i, ""),
    kind: "canvas",
    group,
    modified: file.modified,
  };
  const cards: VaultNode[] = [];
  const links: VaultLink[] = [];
  const idOf = new Map<string, string>();
  for (const card of (Array.isArray(json.nodes) ? json.nodes : []) as CanvasCard[]) {
    if (typeof card !== "object" || card === null || typeof card.id !== "string") continue;
    const own = `${file.path}#${card.id}`;
    let id: string | null = null;
    if (card.type === "file" && typeof card.file === "string") {
      id = notes.has(card.file) ? card.file : null;
    } else if (card.type === "text" && typeof card.text === "string") {
      id = own;
      cards.push({ path: own, label: firstLine(card.text), kind: "canvas_text", group });
    } else if (card.type === "link" && typeof card.url === "string") {
      id = own;
      cards.push({ path: own, label: card.url.replace(/^https?:\/\//, "").slice(0, 80), kind: "canvas_web", group });
    } else if (card.type === "group") {
      id = own;
      const label = typeof card.label === "string" && card.label.trim() ? card.label.trim().slice(0, 80) : "Group";
      cards.push({ path: own, label, kind: "canvas_group", group });
    }
    if (!id) continue;
    idOf.set(card.id, id);
    links.push({ source: file.path, target: id, relation: "on_canvas" });
  }
  for (const edge of (Array.isArray(json.edges) ? json.edges : []) as CanvasEdge[]) {
    if (typeof edge !== "object" || edge === null) continue;
    const from = typeof edge.fromNode === "string" ? idOf.get(edge.fromNode) : undefined;
    const to = typeof edge.toNode === "string" ? idOf.get(edge.toNode) : undefined;
    if (!from || !to || from === to) continue;
    const label = typeof edge.label === "string" && edge.label.trim() ? edge.label.trim() : undefined;
    links.push({ source: from, target: to, relation: "canvas_edge", ...(label ? { label } : {}) });
  }
  return { node, cards, links };
};

/**
 * Every Canvas file a producer holds, as what `assembleVault` takes beyond notes. A file that is
 * not a Canvas (bad JSON) is named in `skipped`, as an unreadable note is, and read no further.
 * `notes` are the paths of the notes that were readable: a file card on any other is left out.
 */
export const readCanvases = (
  canvases: readonly { path: string; text: string; modified: number }[],
  notes: ReadonlySet<string>,
  skipped: string[],
): AssembledMore => {
  const reads: CanvasRead[] = [];
  for (const canvas of canvases) {
    try {
      reads.push(readCanvas(canvas, notes));
    } catch {
      skipped.push(canvas.path);
    }
  }
  return {
    files: reads.map((read) => ({ node: read.node, links: [] })),
    nodes: reads.flatMap((read) => read.cards),
    links: reads.flatMap((read) => read.links),
  };
};
