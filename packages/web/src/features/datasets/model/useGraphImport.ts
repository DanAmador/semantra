import { useCallback, useEffect, useRef, useState } from "react";

import type { Dropped, DroppedFolder } from "./droppedItems";
import { fileNameOfLink, importGraphFromFile, importGraphFromFiles, importGraphFromLink, type ImportedGraph } from "./importGraph";
import { GRAPHIFY_SAMPLE, importSampleGraph, type SampleGraph } from "./sampleGraphs";

import type { FileImportOptions } from "@/entities/query/model/connector";
import { embeddingWords, leftOutWords } from "@/features/obsidian-connector/obsidianCopy";
import { bringInVault } from "@/features/obsidian-connector/vaultSync";
import { sendRequest } from "@/shared/api/network";
import { jobRuntime, type RuntimeJobProgress } from "@/shared/jobs/jobRuntime";
import { errorMessage } from "@/shared/lib/errors";

export interface GraphImportState {
  /** The file (or sample) being imported right now, if any. */
  pending: string | null;
  /** How far a vault's embed pass has got, worded for people; null while nothing reports it. */
  progress: string | null;
  /** The last failure, worded for people; cleared by the next attempt. */
  error: string | null;
  /**
   * What the last import left out or could not keep, worded for people, which is not a failure (a dropped folder
   * cut at the cap, or one whose `.gitignore` left things out); cleared by the next attempt.
   */
  note: string | null;
}

/**
 * Whatever a task says about itself as it runs: a part that failed, a note on a part that did not, a Dataset it made
 * (with its node count when known), and how far the part running now has got (`null` as a new part starts).
 */
interface Told {
  fail: (message: string) => void;
  note: (message: string) => void;
  made: (nodes?: number) => void;
  progress: (report: RuntimeJobProgress | null) => void;
}

/** The graphs a task read, each told as a Dataset it made. */
const madeOf = <T extends ImportedGraph | readonly ImportedGraph[]>({ made }: Told, imported: T): T => {
  for (const graph of Array.isArray(imported) ? imported : [imported]) made((graph as ImportedGraph).nodeCount);
  return imported;
};

/**
 * One import surface's state: at most one import at a time, and every failure kept as an
 * inline message instead of a console error. Resolves to the import, or `null` on failure.
 * Every import also runs as an app-level `import` job (070), which the Scene's jobs popup shows
 * from the moment it starts, whichever surface started it, and keeps after the surface is gone.
 */
export const useGraphImport = () => {
  const [state, setState] = useState<GraphImportState>({ pending: null, progress: null, error: null, note: null });
  const mounted = useRef(true);
  const busy = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Runs one import. A task may say a part of itself failed (`fail`) and still return what the rest made, so a drop of
   * several things shows every failure together and keeps what did import; a task that throws has failed whole. What
   * it notes (`note`) is said beside, as a note, not a failure.
   */
  const run = useCallback(
    async <T,>(label: string, task: (told: Told) => Promise<T>): Promise<T | null> => {
      if (busy.current) return null;
      busy.current = true;
      setState({ pending: label, progress: null, error: null, note: null });
      const job = jobRuntime.start({ kind: "import", label });
      const failures: string[] = [];
      const notes: string[] = [];
      let datasets = 0;
      let nodes: number | undefined = 0;
      const told: Told = {
        fail: (message) => failures.push(message),
        note: (message) => notes.push(message),
        made: (count) => {
          datasets += 1;
          nodes = count === undefined || nodes === undefined ? undefined : nodes + count;
        },
        progress: (report) => {
          jobRuntime.progress(job, report);
          if (mounted.current) setState((current) => ({ ...current, progress: report?.message ?? null }));
        },
      };
      const settle = () => {
        const error = failures.join(" ") || null;
        const note = notes.join(" ") || null;
        jobRuntime.finish(job, {
          status: error ? "failed" : "succeeded",
          count: { datasetsCount: datasets, ...(datasets > 0 && nodes !== undefined ? { nodesCount: nodes } : {}) },
          ...(error ? { error } : {}),
          ...(note ? { note } : {}),
        });
        if (mounted.current) setState({ pending: null, progress: null, error, note });
      };
      try {
        const imported = await task(told);
        settle();
        return imported;
      } catch (error) {
        failures.push(errorMessage(error, "The graph could not be imported."));
        settle();
        return null;
      } finally {
        busy.current = false;
      }
    },
    [],
  );

  /** Files dropped together may describe one model (a liaison graph and its metadata): one import for them all. */
  const readFiles = useCallback(async (files: readonly File[], options?: FileImportOptions): Promise<ImportedGraph[]> => {
    if (files.length > 1) return importGraphFromFiles(files, options);
    const [file] = files;
    return file ? [await importGraphFromFile(file, options)] : [];
  }, []);

  /**
   * Read each dropped folder (an entry tree is walked here, under the import's status) and bring it in as a vault
   * Dataset (`bringInVault` makes the Dataset, remembers a handle for Refresh and announces it, as a pick in the
   * Obsidian pane does). A folder that cannot be read or brought in does not stop the others. What a folder that came
   * in could not read, left out or could not keep is noted in the pane's words (`leftOutWords`): a drop never shows
   * the pane.
   */
  const readFolders = useCallback(async (folders: readonly DroppedFolder[], { fail, note, made, progress }: Told): Promise<void> => {
    for (const folder of folders) {
      try {
        progress(null);
        const synced = await bringInVault(await folder.read(), {
          onProgress: (done, total) => progress({ completed: done, total, message: embeddingWords(done, total) }),
        });
        made();
        for (const words of Object.values(leftOutWords(synced))) if (words) note(words);
      } catch (error) {
        fail(errorMessage(error, "The folder could not be read."));
      }
    }
  }, []);

  /** `options.readWith`: read them with that Ready mapping, whatever else fits (a drop on a library entry, #195). */
  const importFiles = useCallback(
    async (files: readonly File[], options?: FileImportOptions): Promise<ImportedGraph[]> => {
      const [first] = files;
      if (!first) return [];
      const label = files.length > 1 ? `${files.length} files` : first.name;
      return (await run(label, async (says) => madeOf(says, await readFiles(files, options)))) ?? [];
    },
    [run, readFiles],
  );

  /** Folders alone: every failure is said, together. */
  const importFolders = useCallback(
    async (folders: readonly DroppedFolder[]): Promise<void> => {
      const [first] = folders;
      if (!first) return;
      await run(folders.length === 1 ? first.name : `${folders.length} folders`, (told) => readFolders(folders, told));
    },
    [run, readFolders],
  );

  /**
   * What one drop holds, in ONE import: one status, and the failures of every part shown together. (Two imports
   * started in the same tick would not do: only one runs at a time, so the second would be skipped without a word.)
   * The files import first and are returned for the caller to announce; the folders announce themselves.
   */
  const importDropped = useCallback(
    async ({ files, folders }: Dropped, options?: FileImportOptions): Promise<ImportedGraph[]> => {
      if (folders.length === 0) return importFiles(files, options);
      if (files.length === 0) {
        await importFolders(folders);
        return [];
      }
      const label = `${files.length + folders.length} items`;
      const imported = await run(label, async (says) => {
        let made: ImportedGraph[] = [];
        try {
          made = madeOf(says, await readFiles(files, options));
        } catch (error) {
          says.fail(errorMessage(error, "The graph could not be imported."));
        }
        await readFolders(folders, says);
        return made;
      });
      return imported ?? [];
    },
    [run, importFiles, importFolders, readFiles, readFolders],
  );

  const importSample = useCallback(
    (sample: SampleGraph = GRAPHIFY_SAMPLE, options?: FileImportOptions) =>
      run(sample.buttonLabel, async (says) => madeOf(says, await importSampleGraph(sample, sendRequest, options))),
    [run],
  );

  /** A file fetched from a link (#272), only now that the person asked: a Lean proof map streams in compressed. */
  const importLink = useCallback(
    (url: string, options?: FileImportOptions) => {
      let label = url;
      try {
        label = fileNameOfLink(url.trim()) || url;
      } catch {
        // Not a link: the import says so.
      }
      return run(label, async (says) => madeOf(says, await importGraphFromLink(url, options)));
    },
    [run],
  );

  const clearError = useCallback(() => setState((current) => ({ ...current, error: null })), []);
  const clearNote = useCallback(() => setState((current) => ({ ...current, note: null })), []);

  return { ...state, importFiles, importFolders, importDropped, importSample, importLink, clearError, clearNote };
};
