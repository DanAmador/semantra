import { describe, expect, it, vi } from "vitest";

import { readDrop, readDropped, type DroppedThing } from "./droppedItems";

/** A File as the vault reader needs it: a name, a size, and text. */
const fileOf = (name: string, text = "# x\n"): File =>
  ({ name, size: text.length, lastModified: 1700000000000, text: () => Promise.resolve(text) }) as unknown as File;

const fileEntry = (name: string, file = fileOf(name)): FileSystemFileEntry =>
  ({
    isFile: true,
    isDirectory: false,
    name,
    file: (done: (file: File) => void) => done(file),
  }) as unknown as FileSystemFileEntry;

/** A directory entry whose reader hands its children over in batches of `batch`, then an empty one, as Chrome does. */
const directoryEntry = (name: string, children: FileSystemEntry[], batch = 2): FileSystemDirectoryEntry =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let next = 0;
      return {
        readEntries: (done: (entries: FileSystemEntry[]) => void) => {
          done(children.slice(next, next + batch));
          next += batch;
        },
      };
    },
  }) as unknown as FileSystemDirectoryEntry;

/** An entry the walk must never open: reading it fails the test. */
const forbidden = (name: string): FileSystemDirectoryEntry =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      throw new Error(`${name} must not be entered`);
    },
  }) as unknown as FileSystemDirectoryEntry;

const failingFile = (name: string): FileSystemFileEntry =>
  ({ isFile: true, isDirectory: false, name, file: (_done: unknown, fail: (error: Error) => void) => fail(new Error("no")) }) as unknown as FileSystemFileEntry;

const failingDirectory = (name: string): FileSystemDirectoryEntry =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => ({ readEntries: (_done: unknown, fail: (error: Error) => void) => fail(new Error("no")) }),
  }) as unknown as FileSystemDirectoryEntry;

interface FakeItem {
  kind: string;
  getAsFile: () => File | null;
  webkitGetAsEntry?: () => FileSystemEntry | null;
  getAsFileSystemHandle?: () => Promise<unknown>;
}

const list = (items: FakeItem[]) => items as unknown as DataTransferItemList;

/** The vault a dropped folder reads into, once the import asks for it. */
const pickedOf = async (thing: DroppedThing | undefined) => {
  if (thing?.kind !== "folder") throw new Error("expected a folder");
  const source = await thing.folder.read();
  if (!("picked" in source)) throw new Error("expected a picked folder");
  return source.picked;
};

describe("readDropped", () => {
  it("gives a directory handle as a folder and a file as a file, in the order they were dropped", async () => {
    const handle = { kind: "directory", name: "wiki" } as unknown as FileSystemDirectoryHandle;
    const file = fileOf("graph.json", "{}");
    const things = await readDropped(
      list([
        { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(handle) },
        {
          kind: "file",
          getAsFile: () => file,
          getAsFileSystemHandle: () => Promise.resolve({ kind: "file", name: "graph.json" }),
        },
      ]),
    );
    expect(things.map((thing) => thing.kind)).toEqual(["folder", "file"]);
    if (things[0]?.kind !== "folder") throw new Error("expected a folder");
    expect(things[0].folder.name).toBe("wiki");
    await expect(things[0].folder.read()).resolves.toEqual({ handle });
    expect(things[1]).toEqual({ kind: "file", file });
  });

  it("walks a dropped directory entry into a vault named for the folder, with paths below it", async () => {
    const root = directoryEntry("wiki", [
      fileEntry("a.md", fileOf("a.md", "# A\n")),
      directoryEntry("sub", [fileEntry("b.md", fileOf("b.md", "# B\n"))]),
    ]);
    const [thing] = await readDropped(list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }]));
    const picked = await pickedOf(thing);
    expect(picked.name).toBe("wiki");
    expect(picked.files.map((file) => file.path)).toEqual(["a.md", "sub/b.md"]);
  });

  it("does not enter the folders the vault rules skip or its root .gitignore ignores, and names what it cannot read", async () => {
    const root = directoryEntry(
      "repo",
      [
        forbidden(".git"),
        forbidden("node_modules"),
        forbidden("dist"),
        fileEntry(".gitignore", fileOf(".gitignore", "dist/\n")),
        fileEntry("a.md", fileOf("a.md", "# A\n")),
        fileEntry("cover.png", fileOf("cover.png", "png")),
        directoryEntry(".obsidian", [fileEntry("bookmarks.json", fileOf("bookmarks.json", "{}")), fileEntry("app.json")]),
        failingFile("bad.md"),
        failingDirectory("locked"),
        directoryEntry("sub", [failingFile("deep.png")]),
      ],
      20,
    );
    const [thing] = await readDropped(list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }]));
    const picked = await pickedOf(thing);
    expect(picked.files.map((file) => file.path)).toEqual([".obsidian/bookmarks.json", "a.md"]);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["cover.png"]);
    expect(picked.unreadable).toEqual(["bad.md", "locked/", "sub/deep.png"]);
  });

  it("counts what the root .gitignore left out, and walks Graphify's output folder whatever it says", async () => {
    const root = directoryEntry(
      "repo",
      [
        forbidden("dist"),
        forbidden("out"),
        fileEntry(".gitignore", fileOf(".gitignore", "dist/\nout/\n*.log\ngraphify-out/\n")),
        fileEntry("a.log", fileOf("a.log", "l")),
        fileEntry("keep.png", fileOf("keep.png", "k")),
        directoryEntry("graphify-out", [fileEntry("graph.json", fileOf("graph.json", "{}"))]),
      ],
      20,
    );
    const [thing] = await readDropped(list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }]));
    const picked = await pickedOf(thing);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["graphify-out/graph.json", "keep.png"]);
    // dist/ and out/, never entered, and a.log.
    expect(picked.ignored).toBe(3);
  });

  it("reads a directory's entries until the reader gives an empty batch", async () => {
    const names = ["a", "b", "c", "d", "e"].map((name) => `${name}.md`);
    const root = directoryEntry("wiki", names.map((name) => fileEntry(name)), 2);
    const [thing] = await readDropped(list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }]));
    expect((await pickedOf(thing)).files.map((file) => file.path)).toEqual(names);
  });

  it("captures every item before it waits for any, since the list empties once the event is over", async () => {
    const items: FakeItem[] = [
      { kind: "file", getAsFile: () => fileOf("a.json"), webkitGetAsEntry: () => null },
      { kind: "file", getAsFile: () => fileOf("b.json"), webkitGetAsEntry: () => null },
    ];
    const dropping = readDropped(list(items));
    // The browser empties the list as soon as the handler returns.
    items.length = 0;
    expect((await dropping).map((thing) => thing.kind)).toEqual(["file", "file"]);
  });

  it("falls back to the entry when the handle cannot be had, and to the file when there is neither", async () => {
    const root = directoryEntry("wiki", [fileEntry("a.md")]);
    const plain = fileOf("graph.json", "{}");
    const things = await readDropped(
      list([
        { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.reject(new Error("no")), webkitGetAsEntry: () => root },
        { kind: "file", getAsFile: () => plain },
      ]),
    );
    expect(things.map((thing) => thing.kind)).toEqual(["folder", "file"]);
    expect(things[1]).toEqual({ kind: "file", file: plain });
  });

  it("names a dropped entry folder at once and walks it only when the import reads it", async () => {
    const createReader = vi.fn(() => ({ readEntries: (done: (entries: FileSystemEntry[]) => void) => done([]) }));
    const root = { isFile: false, isDirectory: true, name: "wiki", createReader } as unknown as FileSystemDirectoryEntry;
    const [thing] = await readDropped(list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => root }]));
    if (thing?.kind !== "folder") throw new Error("expected a folder");
    expect(thing.folder.name).toBe("wiki");
    expect(createReader).not.toHaveBeenCalled();
    await thing.folder.read();
    expect(createReader).toHaveBeenCalled();
  });

  it("fails the read, not the drop, of a dropped folder whose root cannot be listed, and names the folder", async () => {
    const [thing] = await readDropped(
      list([{ kind: "file", getAsFile: () => null, webkitGetAsEntry: () => failingDirectory("locked") }]),
    );
    if (thing?.kind !== "folder") throw new Error("expected a folder");
    await expect(thing.folder.read()).rejects.toThrow(
      "locked could not be read. Check that this browser may open it, then drop it again.",
    );
  });

  it("skips an item that is not a file (a dragged string)", async () => {
    const things = await readDropped(list([{ kind: "string", getAsFile: () => null }]));
    expect(things).toEqual([]);
  });
});

describe("readDrop", () => {
  it("delivers the files at once where the browser lists no items", () => {
    const file = fileOf("a.json");
    const deliver = vi.fn();
    readDrop({ files: [file] } as unknown as DataTransfer, deliver);
    expect(deliver).toHaveBeenCalledWith({ files: [file], folders: [] });
  });

  it("delivers the files and the folders apart once the items are read", async () => {
    const file = fileOf("a.json");
    const handle = { kind: "directory", name: "wiki" } as unknown as FileSystemDirectoryHandle;
    const deliver = vi.fn();
    readDrop(
      {
        files: [file],
        items: list([
          { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(handle) },
          { kind: "file", getAsFile: () => file },
        ]),
      } as unknown as DataTransfer,
      deliver,
    );
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1));
    expect(deliver).toHaveBeenCalledWith({ files: [file], folders: [{ name: "wiki", read: expect.any(Function) }] });
  });

  it("delivers nothing for no transfer", () => {
    const deliver = vi.fn();
    readDrop(null, deliver);
    expect(deliver).not.toHaveBeenCalled();
  });
});
