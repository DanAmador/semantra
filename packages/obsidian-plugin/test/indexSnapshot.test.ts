// packages/obsidian-plugin/test/indexSnapshot.test.ts
import { readObsidianIndex } from "@semantra/core";
import { describe, expect, it, vi } from "vitest";

import { readIndexSnapshot, type IndexApp, type ObsidianRuntime } from "../src/host/indexSnapshot";

interface FakeFile {
  path: string;
  extension: string;
  basename: string;
  stat: { mtime: number; ctime: number; size: number };
}
const file = (path: string): FakeFile => ({
  path,
  extension: path.slice(path.lastIndexOf(".") + 1),
  basename: path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, ""),
  stat: { mtime: 7, ctime: 3, size: 10 },
});

const files = [file("a.md"), file("folder/b.md"), file("pic.png"), file("boards/plan.canvas")];
const texts: Record<string, string> = {
  "a.md": "# A\nStatus: open",
  "folder/b.md": "# B",
  "boards/plan.canvas": '{"nodes":[],"edges":[]}',
};
const caches: Record<string, unknown> = {
  "a.md": {
    links: [{ link: "b" }, { link: "missing" }, { link: "pic.png" }, { link: "b#^blk" }],
    embeds: [{ link: "folder/b.md" }],
    frontmatterLinks: [
      { key: "map", link: "b" },
      { key: "blocked_by.0", link: "folder/b.md#Heading" },
    ],
    frontmatter: { rank: 2 },
    tags: [{ tag: "#inline" }],
  },
  "folder/b.md": null,
};

/** What the vault adapter holds outside the vault's files: the config folder's. */
const adapterFiles: Record<string, string> = { ".obsidian/bookmarks.json": '{"items":[{"type":"file","path":"a.md"}]}' };

const app = {
  vault: {
    getName: () => "Test Vault",
    getMarkdownFiles: () => files.filter((entry) => entry.extension === "md"),
    getFiles: () => files,
    cachedRead: async (entry: FakeFile) => texts[entry.path]!,
    configDir: ".obsidian",
    adapter: {
      exists: async (path: string) => path in adapterFiles,
      read: async (path: string) => adapterFiles[path]!,
    },
  },
  metadataCache: {
    getFileCache: (entry: FakeFile) => caches[entry.path] ?? null,
    getFirstLinkpathDest: (linkpath: string) =>
      files.find((entry) => entry.path === linkpath || entry.basename === linkpath) ?? null,
  },
} as unknown as IndexApp;

const runtime: ObsidianRuntime = {
  getAllTags: (cache) => (cache.tags ?? []).map((tag) => tag.tag),
  parseLinktext: (linktext) => {
    const at = linktext.indexOf("#");
    return at === -1 ? { path: linktext, subpath: "" } : { path: linktext.slice(0, at), subpath: linktext.slice(at) };
  },
  isModEvent: () => false,
  normalizePath: (path) => path.replace(/\/+/g, "/"),
  openUrl: () => undefined,
  requestUrl: () => Promise.reject(new Error("no network")),
  readLocalFile: () => Promise.reject(new Error("no disk")),
};

describe("readIndexSnapshot (plugin spec §7)", () => {
  it("hands over every Markdown note with its text, its resolved refs, its tags and its frontmatter", async () => {
    const snapshot = await readIndexSnapshot(app, runtime);
    expect(snapshot.name).toBe("Test Vault");
    expect(snapshot.notes.map((note) => note.path)).toEqual(["a.md", "folder/b.md"]);
    const a = snapshot.notes[0]!;
    expect(a).toMatchObject({ text: "# A\nStatus: open", modified: 7, created: 3, size: 10, tags: ["#inline"], frontmatter: { rank: 2 } });
    expect(a.refs).toEqual([
      // A link in a property carries the property's key, so core can leave the `blocked_by` list to its own reading (ticket 053).
      // Properties come first, as they come before the body in the file: core keeps the first block id it sees (ticket 053).
      { kind: "link", target: "folder/b.md", key: "map" },
      { kind: "link", target: "folder/b.md", subpath: "#Heading", key: "blocked_by.0" },
      { kind: "link", target: "folder/b.md" },
      { kind: "link", target: "folder/b.md", subpath: "#^blk" },
      { kind: "embed", target: "folder/b.md" },
    ]);
  });

  it("hands core the note Obsidian resolved for a blocker wikilink, not the first with that file name (ticket 056)", async () => {
    const twins = [file("a.md"), file("x/map.md"), file("y/map.md")];
    const twinTexts: Record<string, string> = { "a.md": "# A\nBlocked by: [[map]]", "x/map.md": "# X", "y/map.md": "# Y" };
    const twinApp = {
      vault: { ...app.vault, getMarkdownFiles: () => twins, cachedRead: async (entry: FakeFile) => twinTexts[entry.path]! },
      metadataCache: {
        // Obsidian resolved the bare name to the second-folder note.
        getFileCache: (entry: FakeFile) => (entry.path === "a.md" ? { links: [{ link: "map" }] } : null),
        getFirstLinkpathDest: () => twins[2],
      },
    } as unknown as IndexApp;
    const snapshot = await readIndexSnapshot(twinApp, runtime);
    expect(snapshot.notes[0]!.refs).toEqual([{ kind: "link", target: "y/map.md" }]);
    expect(readObsidianIndex(snapshot).links.filter((link) => link.source === "a.md")).toEqual([
      expect.objectContaining({ target: "y/map.md", relation: "blocked_by" }),
    ]);
  });

  it("lists a property's links before the body's, so the first block id core keeps is the file's first (ticket 053)", async () => {
    const both = {
      ...app,
      metadataCache: {
        ...app.metadataCache,
        getFileCache: () => ({ links: [{ link: "b#^body" }], frontmatterLinks: [{ key: "related", link: "b#^fm" }] }),
      },
    } as unknown as IndexApp;
    const refs = (await readIndexSnapshot(both, runtime)).notes[0]!.refs;
    expect(refs.map((ref) => ref.subpath)).toEqual(["#^fm", "#^body"]);
  });

  it("hands over each Canvas file by its text, which Obsidian's metadata cache does not index (ticket 015)", async () => {
    const snapshot = await readIndexSnapshot(app, runtime);
    expect(snapshot.canvases).toEqual([{ path: "boards/plan.canvas", text: '{"nodes":[],"edges":[]}', modified: 7, size: 10 }]);
  });

  it("leaves `canvases` out when the vault has no Canvas file", async () => {
    const without = {
      ...app,
      vault: { ...app.vault, getFiles: () => files.filter((entry) => entry.extension !== "canvas") },
    } as unknown as IndexApp;
    expect("canvases" in (await readIndexSnapshot(without, runtime))).toBe(false);
  });

  it("hands over the bookmarks file's text from the config folder, through the adapter (ticket 015)", async () => {
    const snapshot = await readIndexSnapshot(app, runtime);
    expect(snapshot.bookmarks).toBe('{"items":[{"type":"file","path":"a.md"}]}');
  });

  it("leaves `bookmarks` out when the vault keeps none, and reads the config folder where Obsidian says it is", async () => {
    const without = { ...app, vault: { ...app.vault, adapter: { exists: async () => false, read: async () => "" } } } as unknown as IndexApp;
    expect("bookmarks" in (await readIndexSnapshot(without, runtime))).toBe(false);
    const elsewhere = { ...app, vault: { ...app.vault, configDir: "cfg/" } } as unknown as IndexApp;
    adapterFiles["cfg/bookmarks.json"] = "{}";
    expect((await readIndexSnapshot(elsewhere, runtime)).bookmarks).toBe("{}");
    delete adapterFiles["cfg/bookmarks.json"];
  });

  it("leaves `bookmarks` out when the file cannot be read, and the rest of the snapshot stands", async () => {
    const failing = {
      ...app,
      vault: { ...app.vault, adapter: { exists: async () => true, read: async () => Promise.reject(new Error("nope")) } },
    } as unknown as IndexApp;
    // F16: the failure is said in the console, not kept silent.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const snapshot = await readIndexSnapshot(failing, runtime);
    expect("bookmarks" in snapshot).toBe(false);
    expect(snapshot.notes).toHaveLength(2);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("gives a note Obsidian has no cache for no refs, no tags and no frontmatter", async () => {
    const snapshot = await readIndexSnapshot(app, runtime);
    expect(snapshot.notes[1]).toEqual({ path: "folder/b.md", text: "# B", modified: 7, created: 3, size: 10, refs: [], tags: [] });
  });
});
