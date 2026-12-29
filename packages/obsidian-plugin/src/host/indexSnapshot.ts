// packages/obsidian-plugin/src/host/indexSnapshot.ts
import type { IndexedCanvas, IndexedNote, IndexedRef, VaultIndexSnapshot } from "@semantra/core";
import type { App, CachedMetadata, RequestUrlParam, RequestUrlResponse, TFile } from "obsidian";

/**
 * The few functions of Obsidian's runtime the adapter calls, handed in by `main.ts`. The `obsidian`
 * package has no runtime code, so a module that imported them could not be tested; this one
 * imports Obsidian's types only (plugin spec R33).
 */
export interface ObsidianRuntime {
  /** Obsidian's `Platform`: runs on an Apple computer. */
  apple?: boolean;
  getAllTags(cache: CachedMetadata): string[] | null;
  parseLinktext(linktext: string): { path: string; subpath: string };
  isModEvent(event?: MouseEvent | KeyboardEvent | null): boolean | "tab" | "split" | "window";
  /** Obsidian's `normalizePath`: the form of a path its adapter takes. */
  normalizePath(path: string): string;
  /** Open an address in the system browser (only https: links the app hands out). */
  openUrl(url: string): void;
  /** Obsidian's own network request. */
  requestUrl(param: RequestUrlParam): Promise<RequestUrlResponse>;
  /** `FileSystemAdapter.readLocalFile`: a file by its full path, not in the line Obsidian's other reads wait in. */
  readLocalFile(path: string): Promise<ArrayBuffer>;
}

/** The parts of Obsidian's `App` a snapshot reads. */
export interface IndexApp {
  vault: Pick<App["vault"], "getName" | "getMarkdownFiles" | "getFiles" | "cachedRead" | "configDir" | "adapter">;
  metadataCache: Pick<App["metadataCache"], "getFileCache" | "getFirstLinkpathDest">;
}

/** A note's links, embeds and links in its properties, each resolved by Obsidian to a Markdown note. */
const refsOf = (app: IndexApp, runtime: ObsidianRuntime, file: TFile, cache: CachedMetadata | null): IndexedRef[] => {
  if (!cache) return [];
  const refs: IndexedRef[] = [];
  const add = (kind: IndexedRef["kind"], link: string, key?: string) => {
    const { path, subpath } = runtime.parseLinktext(link);
    const target = app.metadataCache.getFirstLinkpathDest(path, file.path);
    if (!target || target.extension !== "md") return;
    refs.push({ kind, target: target.path, ...(subpath ? { subpath } : {}), ...(key ? { key } : {}) });
  };
  // Properties first, as `readVault` reads them (they come before the body): core keeps the first block id it sees per note.
  // The property's key travels with the link: core leaves a `blocked_by` property's links to its own reading of the list.
  for (const ref of cache.frontmatterLinks ?? []) add("link", ref.link, ref.key);
  for (const ref of cache.links ?? []) add("link", ref.link);
  for (const ref of cache.embeds ?? []) add("embed", ref.link);
  return refs;
};

/** The text of Obsidian's bookmarks file, or `undefined` when the vault keeps none or it cannot be read (bookmarks are optional). */
const readBookmarksText = async (app: IndexApp, runtime: ObsidianRuntime): Promise<string | undefined> => {
  try {
    const path = runtime.normalizePath(`${app.vault.configDir}/bookmarks.json`);
    return (await app.vault.adapter.exists(path)) ? await app.vault.adapter.read(path) : undefined;
  } catch (error) {
    console.warn("Semantra could not read Obsidian's bookmarks; the vault is shown without them.", error);
    return undefined;
  }
};

/**
 * Obsidian's index of the vault as plain data (plugin spec §7): every Markdown note with its text
 * (for our extras), the refs Obsidian resolved, `getAllTags`, and the frontmatter Obsidian parsed.
 * The app turns it into a `VaultBundle` with core's `readObsidianIndex`. Canvas files (`.canvas`)
 * are not in the metadata cache: they come as their text, from `getFiles`, in `canvases` (ticket 015).
 * Obsidian's bookmarks (`<configDir>/bookmarks.json`) are no vault file: the adapter reads them, in
 * `bookmarks`. They raise no vault event, so a change shows on the next re-read or view open.
 */
export const readIndexSnapshot = async (
  app: IndexApp,
  runtime: ObsidianRuntime,
  readText: (file: TFile) => Promise<string> = (file) => app.vault.cachedRead(file),
): Promise<VaultIndexSnapshot> => {
  const notes = await Promise.all(
    app.vault.getMarkdownFiles().map(async (file): Promise<IndexedNote> => {
      const text = await readText(file);
      // Asked after the wait, so it is what Obsidian knows of the file by now.
      const cache = app.metadataCache.getFileCache(file);
      const note: IndexedNote = {
        path: file.path,
        text,
        modified: file.stat.mtime,
        created: file.stat.ctime,
        size: file.stat.size,
        refs: refsOf(app, runtime, file, cache),
        tags: (cache ? runtime.getAllTags(cache) : null) ?? [],
      };
      if (cache?.frontmatter) note.frontmatter = { ...cache.frontmatter };
      return note;
    }),
  );
  const canvases = await Promise.all(
    app.vault
      .getFiles()
      .filter((file) => file.extension === "canvas")
      .map(
        async (file): Promise<IndexedCanvas> => ({
          path: file.path,
          text: await readText(file),
          modified: file.stat.mtime,
          size: file.stat.size,
        }),
      ),
  );
  const bookmarks = await readBookmarksText(app, runtime);
  return {
    name: app.vault.getName(),
    notes,
    ...(canvases.length > 0 ? { canvases } : {}),
    ...(bookmarks !== undefined ? { bookmarks } : {}),
  };
};
