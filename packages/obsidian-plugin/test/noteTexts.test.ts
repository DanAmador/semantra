import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createNoteTexts, DISK_READS_AT_ONCE } from "../src/host/noteTexts";

type TFile = Parameters<ReturnType<typeof createNoteTexts>>[0];

const file = (path: string, mtime = 1, size = 1) => ({ path, stat: { mtime, ctime: 1, size } }) as TFile;

describe("createNoteTexts (ticket 308)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "semantra-texts-"));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("reads real files from the disk, without their byte order mark, and asks Obsidian for none", async () => {
    await writeFile(join(root, "a.md"), "\uFEFF# Ünïcode\r\nbody");
    const cachedRead = vi.fn();
    const { mtimeMs, size } = await stat(join(root, "a.md"));
    const read = createNoteTexts({ cachedRead }, (path) => readFile(join(root, path), "utf8"));
    expect(await read(file("a.md", mtimeMs, size))).toBe("# Ünïcode\r\nbody");
    expect(cachedRead).not.toHaveBeenCalled();
  });

  it("keeps a text until the file's time or size changes", async () => {
    const readDisk = vi.fn(async () => "text");
    const read = createNoteTexts({ cachedRead: vi.fn() }, readDisk);
    const note = file("a.md");
    await read(note);
    await read(note);
    expect(readDisk).toHaveBeenCalledTimes(1);
    note.stat.mtime = 2;
    await read(note);
    note.stat.size = 2;
    await read(note);
    expect(readDisk).toHaveBeenCalledTimes(3);
  });

  it("asks Obsidian when there is no disk, or the disk does not give the file", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const cachedRead = vi.fn(async () => "from Obsidian");
    expect(await createNoteTexts({ cachedRead }, null)(file("a.md"))).toBe("from Obsidian");
    expect(await createNoteTexts({ cachedRead }, (path) => readFile(join(root, path), "utf8"))(file("gone.md"))).toBe("from Obsidian");
  });

  it("gives a file neither can read no text, and tries it again next time", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const cachedRead = vi.fn().mockRejectedValueOnce(new Error("gone")).mockResolvedValue("back");
    const read = createNoteTexts({ cachedRead }, null);
    const note = file("a.md");
    expect(await read(note)).toBe("");
    expect(await read(note)).toBe("back");
  });

  it("never has more than its limit of files open", async () => {
    let open = 0;
    let most = 0;
    const read = createNoteTexts({ cachedRead: vi.fn() }, async (path) => {
      most = Math.max(most, (open += 1));
      await new Promise((done) => setTimeout(done, 0));
      open -= 1;
      return path;
    });
    const files = Array.from({ length: DISK_READS_AT_ONCE * 3 + 5 }, (_, i) => file(`${i}.md`));
    expect(await Promise.all(files.map(read))).toEqual(files.map((one) => one.path));
    expect(most).toBe(DISK_READS_AT_ONCE);
  });
});
