// packages/obsidian-plugin/src/host/items.ts
import type { HostItems } from "../../../web/src/shared/host/hostPort";

/** A file or folder as Obsidian's menus and drags hand them over: a folder has `children`. */
export interface FileLike {
  path: string;
  extension?: string;
  children?: unknown;
}

/** The notes and folders among `files`; the vault root ("/") and files that are not notes are left out. */
export const itemsOf = (files: readonly FileLike[]): HostItems => {
  const notes: string[] = [];
  const folders: string[] = [];
  for (const file of files) {
    if (Array.isArray(file.children)) {
      if (file.path && file.path !== "/") folders.push(file.path);
    } else if (file.extension === "md") {
      notes.push(file.path);
    }
  }
  return { notes, folders };
};

export const hasItems = (items: HostItems): boolean => items.notes.length + items.folders.length > 0;
