/**
 * Opening a folder's file under its file node (065): Expand on a `file` node of a folder's Dataset reads
 * the file as its own Dataset. Only whoever kept where the folder's files came from can read one (the
 * Obsidian Connector, `features/obsidian-connector/openFileNode.ts`), so it registers the opener here and
 * the `imported` connector's Expand calls it, without `entities/` importing a feature. As `nodeActions.ts`.
 */

/** Where the file is: the folder's Dataset and the file's vault-relative path. */
export interface FileNodeAt {
  datasetId: string;
  path: string;
}

type FileOpener = (at: FileNodeAt) => Promise<void>;

let opener: FileOpener | undefined;

/** Sets who opens a folder's files, in place of any before; returns how to take it back. */
export const registerFileOpener = (open: FileOpener): (() => void) => {
  opener = open;
  return () => {
    if (opener === open) opener = undefined;
  };
};

type NoteReader = (at: FileNodeAt) => Promise<string | null>;

let noteReader: NoteReader | undefined;

/** Sets who reads a folder's notes, in place of any before; returns how to take it back. */
export const registerNoteReader = (read: NoteReader): (() => void) => {
  noteReader = read;
  return () => {
    if (noteReader === read) noteReader = undefined;
  };
};

/** The note's text as it is on disk now; null when nobody can read it. */
export const readNoteAt = async (at: FileNodeAt): Promise<string | null> => (await noteReader?.(at)) ?? null;

type TextsReader = (datasetId: string) => Promise<void>;

let textsReader: TextsReader | undefined;

/** Sets who reads a whole folder's notes for `termDocs`, in place of any before; returns how to take it back. */
export const registerNoteTexts = (read: TextsReader): (() => void) => {
  textsReader = read;
  return () => {
    if (textsReader === read) textsReader = undefined;
  };
};

/** Has the notes of a Dataset searchable by their words, when somebody can read them. Never rejects. */
export const haveNoteTexts = async (datasetId: string): Promise<void> => {
  try {
    await textsReader?.(datasetId);
  } catch (error) {
    console.warn("Semantra: the notes could not be read; they are searched by name.", error);
  }
};

/** Opens the file with the registered opener; nothing happens when none is registered. */
export const openFileAt = async (at: FileNodeAt): Promise<void> => {
  await opener?.(at);
};
