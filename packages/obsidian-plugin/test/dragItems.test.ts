// packages/obsidian-plugin/test/dragItems.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { canReadDrag, dragSummary, draggableOf, dragSupport, itemsFromDraggable, itemsFromUriText } from "../src/host/dragItems";

describe("reading a drag from the file explorer (plugin spec §10, R16)", () => {
  it("probes which way drags can be read, and claims only Obsidian's own drags when it can tell", () => {
    expect(dragSupport({ dragManager: { draggable: null } })).toBe("drag-manager");
    expect(dragSupport({})).toBe("uri-only");
    // A drag manager with no draggable (a renamed private API) is not one the host can read.
    expect(dragSupport({ dragManager: {} })).toBe("uri-only");
    expect(draggableOf({ dragManager: { draggable: { type: "file" } } })).toEqual({ type: "file" });
    expect(draggableOf({})).toBeNull();
    expect(canReadDrag("drag-manager", { type: "file", file: { path: "a.md", extension: "md" } }, [])).toBe(true);
    // An outside link dragged over the Scene is not Obsidian's: never claimed when the probe can tell.
    expect(canReadDrag("drag-manager", null, ["text/uri-list"])).toBe(false);
    expect(canReadDrag("uri-only", null, ["text/uri-list"])).toBe(true);
    expect(canReadDrag("uri-only", null, ["Files"])).toBe(false);
    // A drag of files from outside (Finder) is the Scene's file drop, never the host's, unless Obsidian names the drag itself.
    expect(canReadDrag("uri-only", null, ["Files", "text/uri-list"])).toBe(false);
    expect(canReadDrag("drag-manager", { type: "link", linktext: "x" }, ["Files"])).toBe(false);
  });

  it("reads Obsidian's own drag state: a file, several files, a folder", () => {
    expect(itemsFromDraggable({ type: "file", file: { path: "a.md", extension: "md" } })).toEqual({ notes: ["a.md"], folders: [] });
    expect(itemsFromDraggable({ type: "files", files: [{ path: "a.md", extension: "md" }, { path: "f", children: [] }] })).toEqual({ notes: ["a.md"], folders: ["f"] });
    expect(itemsFromDraggable({ type: "folder", file: { path: "f", children: [] } })).toEqual({ notes: [], folders: ["f"] });
    expect(itemsFromDraggable({ type: "link", linktext: "x" })).toBeNull();
    expect(itemsFromDraggable(null)).toBeNull();
    expect(itemsFromDraggable({ type: "file", file: { path: "pic.png", extension: "png" } })).toBeNull();
  });

  it("falls back to obsidian:// open links of this vault, resolved against the vault's Markdown files", () => {
    const notes = new Set(["wayfinder/map.md", "Meeting 10.24.md", "Node.js.md", "already.md"]);
    const isNote = (path: string) => notes.has(path);
    const line = (file: string, vault = "Second%20Brain") => `obsidian://open?vault=${vault}&file=${encodeURIComponent(file)}`;
    const text = [line("wayfinder/map"), line("x", "Other"), "https://example.com"].join("\n");
    expect(itemsFromUriText(text, "Second Brain", isNote)).toEqual({ notes: ["wayfinder/map.md"], folders: [] });
    // A dot in a note's name is no extension: the vault says what the link names.
    expect(itemsFromUriText([line("Meeting 10.24"), line("Node.js")].join("\n"), "Second Brain", isNote)).toEqual({
      notes: ["Meeting 10.24.md", "Node.js.md"],
      folders: [],
    });
    // A link that keeps its .md, and one to a file that is not a note (an image) or not in the vault.
    expect(itemsFromUriText([line("already.md"), line("pic.png"), line("gone")].join("\n"), "Second Brain", isNote)).toEqual({
      notes: ["already.md"],
      folders: [],
    });
    expect(itemsFromUriText("nothing here", "Second Brain", isNote)).toBeNull();
  });

  it("sums a drag up for the console with no paths: its type, how many notes and folders", () => {
    const draggable = { type: "files", files: [{ path: "secret/a.md", extension: "md" }, { path: "secret", children: [] }] };
    const summary = dragSummary(draggable);
    expect(summary).toEqual({ type: "files", notes: 1, folders: 1 });
    expect(JSON.stringify(summary)).not.toContain("secret");
    expect(dragSummary(null)).toEqual({ type: null, notes: 0, folders: 0 });
  });
});
