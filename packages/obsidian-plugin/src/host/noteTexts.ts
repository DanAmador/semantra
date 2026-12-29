// packages/obsidian-plugin/src/host/noteTexts.ts
import type { App, TFile } from "obsidian";

/** How many files are read from the disk at once: enough to be quick, far below any limit on open files. */
export const DISK_READS_AT_ONCE = 64;

/** Run at most `most` of the calls at once; the rest wait their turn, in order. */
const limited = (most: number) => {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= most) await new Promise<void>((go) => waiting.push(go));
    else running += 1;
    try {
      return await work();
    } finally {
      // The turn passes to the next in line, or is given up.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
};

/**
 * The text of a vault file, for the index snapshot.
 *
 * Not `vault.cachedRead` alone: Obsidian reads one file at a time, in one line it shares with its own
 * indexing, so 5,000 notes right after a start took over a minute and the start card stayed on
 * "Reading your vault" (ticket 308). The disk is read past that line (Obsidian's `readLocalFile`), many files at once, and a text is kept
 * until Obsidian reports another time or size for its file, so a re-read opens only what changed.
 * `cachedRead` is the fallback: with no disk (`readDisk` null) and for a file the disk would not give.
 * A file neither can read (deleted since it was listed) has no text: it never costs the whole snapshot.
 */
export const createNoteTexts = (
  vault: Pick<App["vault"], "cachedRead">,
  readDisk: ((path: string) => Promise<string>) | null,
): ((file: TFile) => Promise<string>) => {
  const kept = new WeakMap<TFile, { mtime: number; size: number; text: string }>();
  const inTurn = limited(DISK_READS_AT_ONCE);
  const read = async (file: TFile): Promise<string> => {
    if (readDisk) {
      try {
        const text = await inTurn(() => readDisk(file.path));
        // As Obsidian reads it: without a byte order mark.
        return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      } catch (error) {
        console.warn(`Semantra could not read ${file.path} from the disk.`, error);
      }
    }
    return vault.cachedRead(file);
  };
  return async (file) => {
    const { mtime, size } = file.stat;
    const known = kept.get(file);
    if (known && known.mtime === mtime && known.size === size) return known.text;
    try {
      const text = await read(file);
      kept.set(file, { mtime, size, text });
      return text;
    } catch (error) {
      console.warn(`Semantra could not read ${file.path}; it is shown without its text.`, error);
      return "";
    }
  };
};
