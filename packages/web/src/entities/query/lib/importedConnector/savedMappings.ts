import {
  readyMappingById,
  shapeOf,
  summarizeBlueprint,
  unfitPlaces,
  type Blueprint,
  type GraphFile,
  type Mapping,
  type ReadyMapping,
} from "@semantra/core";
import { createStore, get, update, type UseStore } from "idb-keyval";
import { create } from "zustand";

import { useImportedDatasetStore } from "./datasetStore";

import { availableReadyMappings } from "@/entities/query/model/connectorEntries";

/**
 * Ready mappings the user saved (#145): a corrected Mapping, named, with the shape its files have
 * (`shapeOf`), so the next drop of that shape is read with it. They are tried before the ones the
 * available Connectors carry (`availableReadyMappings`, #191), so a user's own reading wins.
 *
 * Where they live is still open in #139; for now, this browser's IndexedDB, not shared. Only this
 * module knows that, so moving them to a workspace or a server changes nothing else.
 */

const KEY = "ready-mappings";

let idb: UseStore | null | undefined;
/** The IndexedDB store, made once; `null` where there is none (a private window, a test). */
const storeOf = (): UseStore | null => {
  if (idb === undefined) {
    try {
      idb = typeof indexedDB === "undefined" ? null : createStore("semantra-mappings", "saved");
    } catch {
      idb = null;
    }
  }
  return idb;
};

interface SavedMappingsState {
  /** Newest first. */
  saved: readonly ReadyMapping[];
  replaceAll: (saved: readonly ReadyMapping[]) => void;
}

export const useSavedMappingsStore = create<SavedMappingsState>((setState) => ({
  saved: [],
  replaceAll: (saved) => setState({ saved }),
}));

/** How many changes this tab has begun: only the last one's result is taken as this tab's list. */
let changes = 0;

/**
 * Change the saved list: here at once, so the next drop is matched against it, and in this
 * browser by changing what is kept there in one transaction (`update`), never by writing this
 * tab's list back. Another tab may have saved since this one read the list, and its list written
 * back would erase that. This tab then takes what the browser keeps, the other tab's included.
 */
const change = async (edit: (saved: readonly ReadyMapping[]) => readonly ReadyMapping[]): Promise<void> => {
  const { saved, replaceAll } = useSavedMappingsStore.getState();
  replaceAll(edit(saved));
  const store = storeOf();
  if (!store) return;
  changes += 1;
  const turn = changes;
  try {
    let kept: readonly ReadyMapping[] = [];
    await update<readonly ReadyMapping[]>(
      KEY,
      (stored) => {
        kept = edit(Array.isArray(stored) ? stored : []);
        return kept;
      },
      store,
    );
    // Transactions end in the order they began: a later change's result has this one's in it.
    if (turn === changes) replaceAll(kept);
  } catch {
    // Saving is best effort: the mapping still reads this session.
  }
};

/**
 * Every ready mapping a drop is matched against: the user's own, newest first, then the ones the
 * available Connectors carry (#191). A Connector that is not available here adds none, so a drop
 * that fits its Ready mapping is read by inference.
 */
export const allReadyMappings = (): readonly ReadyMapping[] => [
  ...useSavedMappingsStore.getState().saved,
  ...availableReadyMappings(),
];

/** A saved ready mapping, or an available Connector's, by its id. */
export const readyMappingOf = (id: string): ReadyMapping | undefined => readyMappingById(id, allReadyMappings());

/**
 * Your mappings deleted in this tab, kept for the Datasets read with them (#196 review). Imported
 * Datasets live only for the session, so this lives exactly as long as the Datasets that need it.
 * Never part of `allReadyMappings`: a drop does not try a deleted mapping.
 */
const deletedThisSession = new Map<string, ReadyMapping>();

/**
 * The Ready mapping a Dataset's files were read with, by its id: one still here, else one of Your
 * mappings deleted since, in this tab. What a Dataset's corrections are counted against and what
 * Reset reads it with (`resetMappingOf`), so a Dataset whose mapping was deleted keeps the reading
 * it had, as it was, and its corrections stay exactly the ones the person made. Never what a new
 * drop or a pick in the library reads with: that is {@link readyMappingOf}.
 */
export const readyMappingThatRead = (id: string): ReadyMapping | undefined =>
  readyMappingOf(id) ?? deletedThisSession.get(id);

/** Read the saved ready mappings from this browser, once at boot. */
export const loadSavedMappings = async (): Promise<void> => {
  const store = storeOf();
  if (!store) return;
  try {
    const saved = await get<ReadyMapping[]>(KEY, store);
    if (Array.isArray(saved)) useSavedMappingsStore.getState().replaceAll(saved);
  } catch {
    // Nothing saved can be read: drops read with the shipped mappings.
  }
};

/**
 * Save a Mapping by name as a ready mapping for files shaped like these. `readWith` is the ready
 * mapping the files were read with, if any: the saved one names every place that one does, not
 * only the ones these files had (`unfitPlaces`, #189), and each drop fits them when it is read.
 * `blueprint` is the Blueprint of the Dataset the Mapping was made on: the saved one keeps it in
 * summary (#193), so it can be drawn before anything is loaded.
 */
export const saveReadyMapping = async (input: {
  name: string;
  mapping: Mapping;
  files: readonly GraphFile[];
  blueprint: Blueprint;
  readWith?: string | null;
}): Promise<ReadyMapping> => {
  // The one that read these files, deleted since or not: the saved mapping names every place it did.
  const readWith = input.readWith ? readyMappingThatRead(input.readWith)?.mapping : undefined;
  const mapping = readWith ? unfitPlaces(input.mapping, readWith, input.files) : input.mapping;
  const ready: ReadyMapping = {
    id: `saved:${crypto.randomUUID()}`,
    name: input.name.trim(),
    shape: shapeOf(mapping, input.files),
    mapping,
    summary: summarizeBlueprint(input.blueprint),
  };
  await change((saved) => [ready, ...saved]);
  return ready;
};

/** A name as two names are compared: its spaces trimmed and run together, its case ignored. */
const nameKey = (name: string): string => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");

/**
 * Whether another of Your mappings has this name (#196 review), compared without case and extra
 * spaces, so the list, a Dataset's "Read with" and a question can always tell two apart. The one
 * being renamed (`exceptId`) may keep its own name in other letters.
 */
export const mappingNameTaken = (
  name: string,
  exceptId: string,
  saved: readonly ReadyMapping[] = useSavedMappingsStore.getState().saved,
): boolean => {
  const key = nameKey(name);
  return saved.some((ready) => ready.id !== exceptId && nameKey(ready.name) === key);
};

/**
 * Rename one of Your mappings (#196). A blank name changes nothing, nor does a name another of
 * Your mappings has ({@link mappingNameTaken}), nor an id that is not one of Your mappings: a
 * Connector's Ready mapping keeps its name. Nothing is read again: the Datasets of this session
 * read with it keep, in their record of what read them, its new name, so one deleted later is
 * named by the last name it had ({@link readWithNow}).
 */
export const renameReadyMapping = async (id: string, name: string): Promise<void> => {
  const trimmed = name.trim();
  if (trimmed === "" || mappingNameTaken(trimmed, id)) return;
  if (!useSavedMappingsStore.getState().saved.some((ready) => ready.id === id)) return;
  const datasets = useImportedDatasetStore.getState();
  for (const dataset of datasets.datasets.values()) {
    if (dataset.readWith?.id === id) datasets.add({ ...dataset, readWith: { id, name: trimmed } });
  }
  await change((saved) => saved.map((ready) => (ready.id === id ? { ...ready, name: trimmed } : ready)));
};

/**
 * Delete one of Your mappings (#196): the next drop is no longer tried against it. A Dataset read
 * with it stays as it was read, and says it was read with a mapping that no longer exists
 * ({@link readWithNow}). A Connector's Ready mapping is never deleted.
 */
export const deleteReadyMapping = async (id: string): Promise<void> => {
  const deleted = useSavedMappingsStore.getState().saved.find((ready) => ready.id === id);
  if (deleted) deletedThisSession.set(id, deleted);
  await change((saved) => saved.filter((ready) => ready.id !== id));
};

/** What read a Dataset's files, as it stands now. */
export interface ReadWithNow {
  id: string;
  /** Its name now: one of Your mappings may have been renamed since. */
  name: string;
  /** It was one of Your mappings, deleted since: the name is the one it had. */
  gone?: true;
}

/**
 * What a Dataset's files were read with, as it stands now (#196): the Ready mapping by the name it
 * has now, or, when it is no longer here (one of Your mappings, deleted since), the name it had and
 * `gone`. `null` for files read as the data suggests. `saved` is Your mappings, this tab's by
 * default; pass the store's list from a component so it follows a rename or a delete.
 */
export const readWithNow = (
  readWith: { id: string; name: string } | null | undefined,
  saved: readonly ReadyMapping[] = useSavedMappingsStore.getState().saved,
): ReadWithNow | null => {
  if (!readWith) return null;
  const ready = readyMappingById(readWith.id, [...saved, ...availableReadyMappings()]);
  return ready ? { id: readWith.id, name: ready.name } : { id: readWith.id, name: readWith.name, gone: true };
};

/**
 * Give a saved ready mapping the Blueprint summary it lacks (#193), from the Dataset a drop it
 * just read became: one saved before summaries were kept gets its own the next time it reads a
 * drop. One that has a summary keeps it (the Dataset it was made on), and one a Connector carries
 * is never written.
 */
export const fillMissingSummary = async (id: string, blueprint: Blueprint): Promise<void> => {
  if (!useSavedMappingsStore.getState().saved.some((ready) => ready.id === id && !ready.summary)) return;
  const summary = summarizeBlueprint(blueprint);
  // Only that mapping, where it is kept too: one another tab gave a summary since keeps it.
  await change((saved) => saved.map((ready) => (ready.id === id && !ready.summary ? { ...ready, summary } : ready)));
};
