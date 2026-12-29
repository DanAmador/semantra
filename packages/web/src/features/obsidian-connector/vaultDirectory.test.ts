import { MAX_NOTE_BYTES } from "@semantra/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ensureVaultPermission,
  MAX_FILE_NODES,
  readPickedFiles,
  readVaultFiles,
  vaultPickingSupported,
} from "./vaultDirectory";

interface Entry {
  name: string;
  text?: string;
  /** A size to report in place of the text's length, for a file too large to make for real. */
  size?: number;
  children?: Entry[];
  failsToList?: boolean;
}

const fileHandleOf = (child: Entry): FileSystemFileHandle =>
  ({
    kind: "file",
    name: child.name,
    getFile: async () =>
      child.text === undefined
        ? Promise.reject(new Error("unreadable"))
        : ({
            name: child.name,
            size: child.size ?? child.text.length,
            lastModified: 1700000000000,
            text: async () => child.text!,
          } as unknown as File),
  }) as unknown as FileSystemFileHandle;

const handleOf = (entry: Entry): FileSystemDirectoryHandle =>
  ({
    kind: "directory",
    name: entry.name,
    getDirectoryHandle: async (name: string) => {
      const child = (entry.children ?? []).find((candidate) => candidate.name === name && candidate.children);
      if (!child) throw new DOMException("not found", "NotFoundError");
      return handleOf(child);
    },
    getFileHandle: async (name: string) => {
      const child = (entry.children ?? []).find((candidate) => candidate.name === name && !candidate.children);
      if (!child) throw new DOMException("not found", "NotFoundError");
      return fileHandleOf(child);
    },
    async *values() {
      if (entry.failsToList) throw new Error("not allowed");
      for (const child of entry.children ?? []) {
        yield child.children || child.failsToList ? handleOf(child) : fileHandleOf(child);
      }
    },
  }) as unknown as FileSystemDirectoryHandle;

const VAULT: Entry = {
  name: "Vault",
  children: [
    { name: "README.md", text: "# R\n" },
    { name: "cover.png", text: "binary" },
    { name: ".obsidian", children: [{ name: "app.json", text: "{}" }] },
    { name: ".trash", children: [{ name: "gone.md", text: "# gone\n" }] },
    { name: "notes", children: [{ name: "a.md", text: "# A\n" }, { name: "broken.md" }] },
    { name: "boards", children: [{ name: "plan.canvas", text: '{"nodes":[],"edges":[]}' }] },
  ],
};

describe("readVaultFiles", () => {
  it("reads only .md and .canvas, skips dotfolders and the trash, and reports what it could not read", async () => {
    const read = await readVaultFiles(handleOf(VAULT));
    expect(read.files.map((file) => file.path).sort()).toEqual(["README.md", "boards/plan.canvas", "notes/a.md"]);
    expect(read.unreadable).toEqual(["notes/broken.md"]);
  });

  it("reads .obsidian/bookmarks.json, the one file out of a dotfolder, and nothing else in .obsidian", async () => {
    const read = await readVaultFiles(
      handleOf({
        name: "Vault",
        children: [
          { name: "a.md", text: "# A" },
          { name: ".obsidian", children: [{ name: "app.json", text: "{}" }, { name: "bookmarks.json", text: '{"items":[]}' }, { name: "notes.md", text: "x" }] },
        ],
      }),
    );
    expect(read.files.map((file) => file.path)).toEqual([".obsidian/bookmarks.json", "a.md"]);
    expect(read.files[0]).toMatchObject({ text: '{"items":[]}', modified: 1700000000000 });
    expect(read.unreadable).toEqual([]);
  });

  it("reads the bookmarks from a settings folder of another name", async () => {
    const read = await readVaultFiles(handleOf({ name: "V", children: [{ name: ".settings", children: [{ name: "bookmarks.json", text: "{}" }, { name: "notes.md", text: "x" }] }] }));
    expect(read.files.map((file) => file.path)).toEqual([".settings/bookmarks.json"]);
  });

  it("reads no bookmarks from a vault without .obsidian, or without bookmarks.json, and says nothing of it", async () => {
    const none = await readVaultFiles(handleOf({ name: "V", children: [{ name: "a.md", text: "# A" }] }));
    const noFile = await readVaultFiles(handleOf({ name: "V", children: [{ name: ".obsidian", children: [{ name: "app.json", text: "{}" }] }] }));
    expect(none.files.map((file) => file.path)).toEqual(["a.md"]);
    expect(noFile.files).toEqual([]);
    expect(noFile.unreadable).toEqual([]);
  });

  it("names a bookmarks file past the size limit in unreadable", async () => {
    const read = await readVaultFiles(
      handleOf({ name: "V", children: [{ name: ".obsidian", children: [{ name: "bookmarks.json", text: "{}", size: MAX_NOTE_BYTES + 1 }] }] }),
    );
    expect(read.files).toEqual([]);
    expect(read.unreadable).toEqual([".obsidian/bookmarks.json"]);
  });

  it("carries each file's modified time and size, which the embedding cache keys on", async () => {
    const read = await readVaultFiles(handleOf(VAULT));
    expect(read.files[0]).toMatchObject({ modified: 1700000000000, size: 4 });
  });

  it("skips node_modules and hidden .md files, which Obsidian does not show either", async () => {
    const read = await readVaultFiles(
      handleOf({
        name: "Vault",
        children: [
          { name: "node_modules", children: [{ name: "readme.md", text: "x" }] },
          { name: ".hidden.md", text: "x" },
          { name: "Real.MD", text: "# Real\n" },
        ],
      }),
    );
    expect(read.files.map((file) => file.path)).toEqual(["Real.MD"]);
    expect(read.unreadable).toEqual([]);
  });

  it("orders files and unreadable paths by character code, the same on every machine", async () => {
    const read = await readVaultFiles(
      handleOf({
        name: "Vault",
        children: [
          { name: "b.md", text: "b" },
          { name: "B.md", text: "B" },
          { name: "a.md", text: "a" },
          { name: "z-broken.md" },
          { name: "Z-broken.md" },
        ],
      }),
    );
    expect(read.files.map((file) => file.path)).toEqual(["B.md", "a.md", "b.md"]);
    expect(read.unreadable).toEqual(["Z-broken.md", "z-broken.md"]);
  });

  it("reports a subfolder that will not list as unreadable instead of aborting the walk", async () => {
    const read = await readVaultFiles(
      handleOf({
        name: "Vault",
        children: [
          { name: "a.md", text: "# A\n" },
          { name: "locked", failsToList: true },
          { name: "open", children: [{ name: "b.md", text: "# B\n" }] },
        ],
      }),
    );
    expect(read.files.map((file) => file.path)).toEqual(["a.md", "open/b.md"]);
    expect(read.unreadable).toEqual(["locked/"]);
  });

  it("stops descending at a depth no real vault reaches, so a symlink loop cannot run forever", async () => {
    const loop: Entry = { name: "loop", children: [] };
    loop.children = [{ name: "note.md", text: "# deep\n" }, loop];
    const read = await readVaultFiles(handleOf({ name: "Vault", children: [{ name: "top.md", text: "# top\n" }, loop] }));
    // MAX_DEPTH is 40: the folders at depths 0 (the vault) to 40 are walked, one note each, and the
    // folder at depth 41 is cut and named.
    expect(read.files).toHaveLength(40 + 1);
    expect(read.unreadable).toHaveLength(1);
    expect(read.unreadable[0]).toMatch(/\/$/);
  });

  it("names a note larger than the cap in unreadable and never reads its text", async () => {
    const read = await readVaultFiles(
      handleOf({
        name: "Vault",
        children: [
          { name: "huge.md", text: "x", size: MAX_NOTE_BYTES + 1 },
          { name: "edge.md", text: "x", size: MAX_NOTE_BYTES },
        ],
      }),
    );
    expect(read.files.map((file) => file.path)).toEqual(["edge.md"]);
    expect(read.unreadable).toEqual(["huge.md"]);
  });
});

/** A tree of `path` to text, as the fake handles read it. */
const treeOf = (name: string, paths: Array<[string, string]>): Entry => {
  const root: Entry = { name, children: [] };
  for (const [path, text] of paths) {
    const parts = path.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.children!.find((child) => child.name === part && child.children);
      if (!next) {
        next = { name: part, children: [] };
        at.children!.push(next);
      }
      at = next;
    }
    at.children!.push({ name: parts.at(-1)!, text });
  }
  return root;
};

const FILE_TREE: Array<[string, string]> = [
  ["a/n.md", "# N\n"],
  ["a/img.png", "binary"],
  ["data/graph.json", "{}"],
  [".git/x", "x"],
  ["node_modules/y.js", "y"],
  [".DS_Store", "x"],
];

describe("readVaultFiles lists every file that is not a note", () => {
  it("lists them as entries with their size and time, keeps each handle, and reads only the notes", async () => {
    const read = await readVaultFiles(handleOf(treeOf("Vault", FILE_TREE)));
    expect(read.files.map((file) => file.path)).toEqual(["a/n.md"]);
    expect(read.entries).toEqual([
      { path: "a/img.png", size: 6, modified: 1700000000000 },
      { path: "data/graph.json", size: 2, modified: 1700000000000 },
    ]);
    expect([...read.sources.keys()]).toEqual(["a/img.png", "data/graph.json"]);
    expect(read.sources.get("a/img.png")).toMatchObject({ kind: "file", name: "img.png" });
    expect(read.cut).toBe(0);
    expect(read.unreadable).toEqual([]);
  });

  it("leaves out what the root .gitignore ignores, and does not read it for a vault that has none", async () => {
    const read = await readVaultFiles(handleOf(treeOf("Vault", [...FILE_TREE, [".gitignore", "data/\n"]])));
    expect(read.entries.map((entry) => entry.path)).toEqual(["a/img.png"]);
    expect([...read.sources.keys()]).toEqual(["a/img.png"]);
  });

  it("does not walk a folder the .gitignore ignores: a note and a png inside it are neither listed nor read", async () => {
    const read = await readVaultFiles(
      handleOf(treeOf("Vault", [["build/n.md", "# N\n"], ["build/x.png", "x"], ["keep.md", "# K\n"], [".gitignore", "build/\n"]])),
    );
    expect(read.files.map((file) => file.path)).toEqual(["keep.md"]);
    expect(read.entries).toEqual([]);
    expect(read.unreadable).toEqual([]);
  });

  it("counts the folders and files the .gitignore left out, and never leaves out Graphify's output folder", async () => {
    const read = await readVaultFiles(
      handleOf(
        treeOf("Vault", [
          ["build/x.png", "x"],
          ["build/deep/y.png", "y"],
          ["out/z.png", "z"],
          ["a.log", "l"],
          ["sub/b.log", "l"],
          ["keep.png", "k"],
          ["graphify-out/graph.json", "{}"],
          [".gitignore", "build/\nout/\n*.log\ngraphify-out/\n"],
        ]),
      ),
    );
    expect(read.entries.map((entry) => entry.path)).toEqual(["graphify-out/graph.json", "keep.png"]);
    // build/ and out/ (one each, not entered), and the two .log files.
    expect(read.ignored).toBe(4);
  });

  it("counts nothing left out where there is no .gitignore", async () => {
    expect((await readVaultFiles(handleOf(treeOf("Vault", FILE_TREE)))).ignored).toBe(0);
  });

  it("never drops a note in a folder that is not ignored for a file pattern, only the files that are not notes", async () => {
    const read = await readVaultFiles(handleOf(treeOf("Vault", [["n.md", "# N\n"], ["docs/d.md", "# D\n"], ["x.json", "{}"], [".gitignore", "*.md\n*.json\n"]])));
    expect(read.files.map((file) => file.path)).toEqual(["docs/d.md", "n.md"]);
    expect(read.entries).toEqual([]);
  });

  it("stops listing at the cap, counts what it left out, and never cuts a note", async () => {
    const plain: Array<[string, string]> = Array.from({ length: MAX_FILE_NODES + 1 }, (_, at) => [`f/${at}.bin`, "x"]);
    const read = await readVaultFiles(handleOf(treeOf("Vault", [...plain, ["z/last.md", "# Last\n"]])));
    expect(MAX_FILE_NODES).toBe(10_000);
    expect(read.entries).toHaveLength(MAX_FILE_NODES);
    expect(read.sources.size).toBe(MAX_FILE_NODES);
    expect(read.cut).toBe(1);
    expect(read.files.map((file) => file.path)).toEqual(["z/last.md"]);
  });

  it("names a file the browser will not hand over in unreadable, not in the entries", async () => {
    const tree = treeOf("Vault", [["ok.png", "x"]]);
    tree.children!.push({ name: "locked.png" });
    const read = await readVaultFiles(handleOf(tree));
    expect(read.entries.map((entry) => entry.path)).toEqual(["ok.png"]);
    expect(read.unreadable).toEqual(["locked.png"]);
  });
});

/** A File as `<input webkitdirectory>` hands it over: the relative path begins with the picked folder. */
const pickedFile = (relativePath: string, text: string | null = "# x\n", size?: number): File =>
  ({
    name: relativePath.split("/").at(-1),
    webkitRelativePath: relativePath,
    size: size ?? text?.length ?? 0,
    lastModified: 1700000000000,
    text: () => (text === null ? Promise.reject(new Error("unreadable")) : Promise.resolve(text)),
  }) as unknown as File;

describe("readPickedFiles", () => {
  it("takes the picked folder's name from the first segment and the rest as the vault path", async () => {
    const picked = await readPickedFiles([pickedFile("Vault/notes/a.md", "# A\n"), pickedFile("Vault/README.md")]);
    expect(picked.name).toBe("Vault");
    expect(picked.files.map((file) => file.path)).toEqual(["README.md", "notes/a.md"]);
    expect(picked.files[1]).toMatchObject({ text: "# A\n", modified: 1700000000000, size: 4 });
  });

  it("keeps the same paths the handle walk keeps, since both ask one set of skip rules", async () => {
    const names: Array<[string, string]> = [
      ["README.md", "# R\n"],
      ["cover.png", "binary"],
      [".obsidian/app.json", "{}"],
      [".obsidian/notes.md", "# hidden folder\n"],
      [".trash/gone.md", "# gone\n"],
      ["node_modules/readme.md", "x"],
      [".hidden.md", "x"],
      ["Real.MD", "# Real\n"],
      ["notes/a.md", "# A\n"],
      ["boards/plan.canvas", "{}"],
      [".obsidian/workspace.canvas", "{}"],
      [".obsidian/bookmarks.json", '{"items":[]}'],
      ["notes/.draft.md", "x"],
      ["notes/.git/config.md", "x"],
      ["notes/deep/node_modules/b.md", "x"],
    ];
    const tree = (paths: Array<[string, string]>): Entry => {
      const root: Entry = { name: "Vault", children: [] };
      for (const [path, text] of paths) {
        const parts = path.split("/");
        let at = root;
        for (const part of parts.slice(0, -1)) {
          let next = at.children!.find((child) => child.name === part && child.children);
          if (!next) {
            next = { name: part, children: [] };
            at.children!.push(next);
          }
          at = next;
        }
        at.children!.push({ name: parts.at(-1)!, text });
      }
      return root;
    };
    const walked = await readVaultFiles(handleOf(tree(names)));
    const picked = await readPickedFiles(names.map(([path, text]) => pickedFile(`Vault/${path}`, text)));
    expect(picked.files.map((file) => file.path)).toEqual(walked.files.map((file) => file.path));
    expect(picked.files.map((file) => file.path)).toEqual([".obsidian/bookmarks.json", "README.md", "Real.MD", "boards/plan.canvas", "notes/a.md"]);
  });

  it("names a file whose text will not read in unreadable and goes on", async () => {
    const picked = await readPickedFiles([
      pickedFile("Vault/b-broken.md", null),
      pickedFile("Vault/A-broken.md", null),
      pickedFile("Vault/ok.md"),
    ]);
    expect(picked.files.map((file) => file.path)).toEqual(["ok.md"]);
    expect(picked.unreadable).toEqual(["A-broken.md", "b-broken.md"]);
  });

  it("orders by character code, as the walk does", async () => {
    const picked = await readPickedFiles([pickedFile("V/b.md"), pickedFile("V/B.md"), pickedFile("V/a.md")]);
    expect(picked.files.map((file) => file.path)).toEqual(["B.md", "a.md", "b.md"]);
  });

  it("gives an empty, nameless read for no files", async () => {
    expect(await readPickedFiles([])).toEqual({
      name: "",
      files: [],
      unreadable: [],
      entries: [],
      cut: 0,
      ignored: 0,
      sources: new Map(),
    });
  });

  it("names a flat pick, whose files have no folder segment, vault and never nothing", async () => {
    const flat = { ...pickedFile("a.md"), webkitRelativePath: "" } as File;
    const picked = await readPickedFiles([flat]);
    expect(picked.name).toBe("vault");
    expect(picked.files.map((file) => file.path)).toEqual(["a.md"]);
  });

  it("names a note larger than the cap in unreadable, as the walk does", async () => {
    const picked = await readPickedFiles([
      pickedFile("Vault/huge.md", "x", MAX_NOTE_BYTES + 1),
      pickedFile("Vault/edge.md", "x", MAX_NOTE_BYTES),
    ]);
    expect(picked.files.map((file) => file.path)).toEqual(["edge.md"]);
    expect(picked.unreadable).toEqual(["huge.md"]);
  });
});

describe("readPickedFiles lists every file that is not a note", () => {
  const PICKED = FILE_TREE.map(([path, text]) => pickedFile(`Vault/${path}`, text));

  it("lists them as entries with their size and time, keeps each File, and never reads one's text", async () => {
    const image = pickedFile("Vault/a/img.png", "binary");
    const text = vi.spyOn(image, "text");
    const picked = await readPickedFiles([image, ...PICKED.filter((file) => file.webkitRelativePath !== "Vault/a/img.png")]);
    expect(picked.files.map((file) => file.path)).toEqual(["a/n.md"]);
    expect(picked.entries).toEqual([
      { path: "a/img.png", size: 6, modified: 1700000000000 },
      { path: "data/graph.json", size: 2, modified: 1700000000000 },
    ]);
    expect(picked.sources.get("a/img.png")).toBe(image);
    expect([...picked.sources.keys()]).toEqual(["a/img.png", "data/graph.json"]);
    expect(text).not.toHaveBeenCalled();
    expect(picked.cut).toBe(0);
  });

  it("leaves out what the root .gitignore ignores", async () => {
    const picked = await readPickedFiles([...PICKED, pickedFile("Vault/.gitignore", "data/\n")]);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["a/img.png"]);
  });

  it("does not read a folder the .gitignore ignores, and never drops a root note for a file pattern", async () => {
    const picked = await readPickedFiles([
      pickedFile("Vault/build/n.md"),
      pickedFile("Vault/build/x.png", "x"),
      pickedFile("Vault/n.md"),
      pickedFile("Vault/.gitignore", "build/\n*.md\n"),
    ]);
    expect(picked.files.map((file) => file.path)).toEqual(["n.md"]);
    expect(picked.entries).toEqual([]);
  });

  it("counts the folders and files the .gitignore left out, as the walk does, and never leaves out Graphify's output", async () => {
    const picked = await readPickedFiles([
      pickedFile("Vault/build/x.png", "x"),
      pickedFile("Vault/build/deep/y.png", "y"),
      pickedFile("Vault/out/z.png", "z"),
      pickedFile("Vault/a.log", "l"),
      pickedFile("Vault/sub/b.log", "l"),
      pickedFile("Vault/keep.png", "k"),
      pickedFile("Vault/graphify-out/graph.json", "{}"),
      // A folder the rules skip is not the .gitignore's to count.
      pickedFile("Vault/node_modules/m.png", "m"),
      pickedFile("Vault/.gitignore", "build/\nout/\n*.log\ngraphify-out/\nnode_modules/\n"),
    ]);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["graphify-out/graph.json", "keep.png"]);
    expect(picked.ignored).toBe(4);
  });

  it("stops listing at the cap and counts what it left out", async () => {
    const plain = Array.from({ length: MAX_FILE_NODES + 1 }, (_, at) => pickedFile(`Vault/f/${at}.bin`, "x"));
    const picked = await readPickedFiles([...plain, pickedFile("Vault/z/last.md")]);
    expect(picked.entries).toHaveLength(MAX_FILE_NODES);
    expect(picked.cut).toBe(1);
    expect(picked.files.map((file) => file.path)).toEqual(["z/last.md"]);
  });

  it("takes a file's path from pathOf when one is given, since webkitRelativePath cannot be set on a File", async () => {
    const dropped = (name: string): File => ({ ...pickedFile(name, "# x\n"), webkitRelativePath: "" }) as File;
    const paths = new Map<File, string>();
    const note = dropped("n.md");
    const image = dropped("img.png");
    paths.set(note, "Dropped/docs/n.md");
    paths.set(image, "Dropped/docs/img.png");
    const picked = await readPickedFiles([note, image], (file) => paths.get(file)!);
    expect(picked.name).toBe("Dropped");
    expect(picked.files.map((file) => file.path)).toEqual(["docs/n.md"]);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["docs/img.png"]);
  });
});

describe("persistence", () => {
  // The module keeps its IndexedDB store once made, so each test re-imports it fresh against a
  // fresh fake factory. Without that, the second test would talk to the first test's database.
  const load = async () => {
    vi.resetModules();
    return import("./vaultDirectory");
  };

  // A real FileSystemDirectoryHandle is structured-cloneable in browsers, which is what lets
  // IndexedDB keep it. fake-indexeddb clones too, but the walk's fake handle carries functions,
  // so the round trip uses a plain stand-in.
  const standIn = (name: string): FileSystemDirectoryHandle =>
    ({ kind: "directory", name }) as unknown as FileSystemDirectoryHandle;

  beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps a handle for its Dataset and recalls null for another", async () => {
    const vault = await load();
    await vault.rememberVault("dataset-a", standIn("Vault"));
    expect(await vault.recallVault("dataset-a")).toMatchObject({ kind: "directory", name: "Vault" });
    expect(await vault.recallVault("dataset-b")).toBeNull();
  });

  const DAY = 24 * 60 * 60 * 1000;
  const T0 = 1_760_000_000_000;

  it("forgets the handle of one Dataset and leaves the others", async () => {
    const vault = await load();
    await vault.rememberVault("dataset-a", standIn("A"));
    await vault.rememberVault("dataset-b", standIn("B"));
    await vault.forgetVault("dataset-a");
    expect(await vault.recallVault("dataset-a")).toBeNull();
    expect(await vault.recallVault("dataset-b")).toMatchObject({ name: "B" });
  });

  it("keeps vectors by content key, for any Dataset, and finds only the keys asked for", async () => {
    const vault = await load();
    await vault.rememberVectors({ "m|q8|aaaa": "AAAA", "m|q8|bbbb": "BBBB" }, T0);
    const recalled = await vault.recallVectors(["m|q8|aaaa", "m|q8|cccc"], T0);
    expect(recalled.vectors).toEqual(new Map([["m|q8|aaaa", "AAAA"]]));
    expect(recalled.stale).toEqual(new Set());
  });

  it("merges a later write with what is kept, since other vaults share the store", async () => {
    const vault = await load();
    await vault.rememberVectors({ "m|q8|aaaa": "AAAA" }, T0);
    await vault.rememberVectors({ "m|q8|bbbb": "BBBB" }, T0);
    expect((await vault.recallVectors(["m|q8|aaaa", "m|q8|bbbb"], T0)).vectors.size).toBe(2);
  });

  it("calls a vector stale only when it was last used more than a day ago", async () => {
    const vault = await load();
    await vault.rememberVectors({ "m|q8|old": "OOOO" }, T0);
    await vault.rememberVectors({ "m|q8|new": "NNNN" }, T0 + DAY);
    const recalled = await vault.recallVectors(["m|q8|old", "m|q8|new"], T0 + DAY + 1);
    expect(recalled.stale).toEqual(new Set(["m|q8|old"]));
  });

  it("prunes vectors unused for more than 30 days, sparing newer ones and every handle", async () => {
    const vault = await load();
    await vault.rememberVault("dataset-a", standIn("Vault"));
    await vault.rememberVectors({ "m|q8|old": "OOOO" }, T0);
    await vault.rememberVectors({ "m|q8|kept": "KKKK" }, T0 + DAY);
    await vault.pruneVectors(T0 + 30 * DAY + 1);
    const recalled = await vault.recallVectors(["m|q8|old", "m|q8|kept"], T0 + 30 * DAY + 1);
    expect([...recalled.vectors.keys()]).toEqual(["m|q8|kept"]);
    expect(await vault.recallVault("dataset-a")).toMatchObject({ name: "Vault" });
  });

  it("spares a vector a sync wrote again, which is how a used one outlives the prune", async () => {
    const vault = await load();
    await vault.rememberVectors({ "m|q8|used": "UUUU" }, T0);
    await vault.rememberVectors({ "m|q8|used": "UUUU" }, T0 + 20 * DAY);
    await vault.pruneVectors(T0 + 40 * DAY);
    expect((await vault.recallVectors(["m|q8|used"], T0 + 40 * DAY)).vectors.size).toBe(1);
  });

  it("keeps no vectors under a Dataset id any more, only handles", async () => {
    const { keys, createStore } = await import("idb-keyval");
    const vault = await load();
    await vault.rememberVault("dataset-a", standIn("Vault"));
    await vault.rememberVectors({ "m|q8|aaaa": "AAAA" }, T0);
    const all = (await keys(createStore("semantra-vaults", "vaults"))).map(String).sort();
    expect(all).toEqual(["handle:dataset-a", "vector:m|q8|aaaa"]);
  });

  it("forgets every vector whatever its age and no handle, and is a quiet no-op when there are none (ticket 031)", async () => {
    const { keys, createStore } = await import("idb-keyval");
    const vault = await load();
    await expect(vault.forgetVectorCache()).resolves.toBeUndefined();
    await vault.rememberVault("dataset-a", standIn("Vault"));
    await vault.rememberVectors({ "m|q8|aaaa": "AAAA", "m|q8|bbbb": "BBBB" }, T0);
    await vault.forgetVectorCache();
    expect((await keys(createStore("semantra-vaults", "vaults"))).map(String)).toEqual(["handle:dataset-a"]);
  });

  it("does nothing, and does not throw, without IndexedDB", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const vault = await load();
    await expect(vault.rememberVault("dataset-a", standIn("Vault"))).resolves.toBeUndefined();
    await expect(vault.rememberVectors({ "m|q8|aaaa": "AAAA" })).resolves.toBeUndefined();
    await expect(vault.pruneVectors()).resolves.toBeUndefined();
    await expect(vault.forgetVectorCache()).resolves.toBeUndefined();
    await expect(vault.forgetVault("dataset-a")).resolves.toBeUndefined();
    expect(await vault.recallVault("dataset-a")).toBeNull();
    expect((await vault.recallVectors(["m|q8|aaaa"])).vectors.size).toBe(0);
  });
});

describe("persistence when IndexedDB fails", () => {
  // idb-keyval is replaced with a `set` and `get` that reject. A real failure (quota, a failed
  // open) cannot be provoked on demand under fake-indexeddb, and a DataCloneError only reaches
  // the handle, never the string vectors, so one mock gives both writes the same deterministic
  // failure. IndexedDB itself is present, so the early return for missing IndexedDB is not taken.
  const loadFailing = async () => {
    vi.resetModules();
    vi.doMock("idb-keyval", async (importOriginal) => ({
      ...(await importOriginal<typeof import("idb-keyval")>()),
      set: vi.fn().mockRejectedValue(new Error("QuotaExceededError")),
      setMany: vi.fn().mockRejectedValue(new Error("QuotaExceededError")),
      del: vi.fn().mockRejectedValue(new Error("delete failed")),
      get: vi.fn().mockRejectedValue(new Error("read failed")),
      getMany: vi.fn().mockRejectedValue(new Error("read failed")),
      entries: vi.fn().mockRejectedValue(new Error("read failed")),
    }));
    return import("./vaultDirectory");
  };
  const handle = { kind: "directory", name: "Vault" } as unknown as FileSystemDirectoryHandle;

  beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
  });
  afterEach(() => {
    vi.doUnmock("idb-keyval");
    vi.unstubAllGlobals();
  });

  it("rejects from rememberVault, so the caller can say the folder will not be remembered", async () => {
    const vault = await loadFailing();
    await expect(vault.rememberVault("dataset-a", handle)).rejects.toThrow("QuotaExceededError");
  });

  it("rejects from rememberVectors", async () => {
    const vault = await loadFailing();
    await expect(vault.rememberVectors({ "m|q8|aaaa": "AAAA" })).rejects.toThrow("QuotaExceededError");
  });

  it("rejects from pruneVectors and forgetVault, which are writes too", async () => {
    const vault = await loadFailing();
    await expect(vault.pruneVectors()).rejects.toThrow("read failed");
    await expect(vault.forgetVault("dataset-a")).rejects.toThrow("delete failed");
  });

  it("still recalls null and nothing found when a read fails", async () => {
    const vault = await loadFailing();
    expect(await vault.recallVault("dataset-a")).toBeNull();
    const recalled = await vault.recallVectors(["m|q8|aaaa"]);
    expect(recalled.vectors.size).toBe(0);
    expect(recalled.stale.size).toBe(0);
  });
});

describe("ensureVaultPermission", () => {
  const handleWith = (query: PermissionState, request: PermissionState) => {
    const queryPermission = vi.fn(async () => query);
    const requestPermission = vi.fn(async () => request);
    return {
      handle: { queryPermission, requestPermission } as unknown as FileSystemDirectoryHandle,
      queryPermission,
      requestPermission,
    };
  };

  it("is true without asking again when the grant is still there", async () => {
    const { handle, requestPermission } = handleWith("granted", "denied");
    expect(await ensureVaultPermission(handle)).toBe(true);
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("asks when the grant has lapsed, and is true when the user allows it", async () => {
    const { handle, requestPermission } = handleWith("prompt", "granted");
    expect(await ensureVaultPermission(handle)).toBe(true);
    expect(requestPermission).toHaveBeenCalledWith({ mode: "read" });
  });

  it("is false when the user refuses", async () => {
    const { handle } = handleWith("prompt", "denied");
    expect(await ensureVaultPermission(handle)).toBe(false);
  });

  it("only ever asks for read access", async () => {
    const { handle, queryPermission } = handleWith("prompt", "granted");
    await ensureVaultPermission(handle);
    expect(queryPermission).toHaveBeenCalledWith({ mode: "read" });
  });
});

describe("vaultPickingSupported", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is true where the browser can pick a directory", () => {
    vi.stubGlobal("window", { showDirectoryPicker: vi.fn() });
    expect(vaultPickingSupported()).toBe(true);
  });

  it("is false in a browser without it", () => {
    vi.stubGlobal("window", {});
    expect(vaultPickingSupported()).toBe(false);
  });

  it("is false where there is no window at all", () => {
    vi.stubGlobal("window", undefined);
    expect(vaultPickingSupported()).toBe(false);
  });
});
