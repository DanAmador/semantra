import { create } from "zustand";

import type { RecordRow } from "./recordsModel";
import type { ShowOutcome } from "./showInScene";

/**
 * A row shown in the Scene from a Dataset's page (#205), and the way back to it. The page goes to
 * the Scene and shows the row there; the Scene's notice slot then says what was shown and offers
 * "Back to its records" (`RecordsTripNotice`), which returns to the page on the same table and
 * search, where the row is still marked. It lasts only while the selection it describes holds: the
 * notice ends it once the row is no longer selected, shown, or in the Scene at all. Presentation
 * only: it changes nothing in the Scene.
 */
export interface RecordsTrip {
  /** Which trip this is: a newer one replaces it, and an older one's outcome is then dropped. */
  id: number;
  sourceId: string;
  /** The page's address when the row was shown: its table and its search. */
  backTo: string;
  /** The row as its table has it: a node, or a link with both its ends. */
  row: RecordRow;
  /** The table it came from, and its Dataset, as a person reads them. */
  table: string;
  dataset: string;
  /** Shown, or why it could not be; `null` while it is on its way (a Group opening, a Dataset loading). */
  outcome: ShowOutcome | null;
  /** "Back to its records" was followed: the page it leads to takes the trip and puts focus on its table. */
  returning: boolean;
}

interface RecordsTripState {
  trip: RecordsTrip | null;
}

export const useRecordsTripStore = create<RecordsTripState>(() => ({ trip: null }));

let nextId = 0;

/** A row is on its way to the Scene: the notice says so until it is shown, or says why not. */
export const startRecordsTrip = (trip: Omit<RecordsTrip, "id" | "outcome" | "returning">): number => {
  nextId += 1;
  useRecordsTripStore.setState({ trip: { ...trip, id: nextId, outcome: null, returning: false } });
  return nextId;
};

/** Whether this trip is still the one on its way: not replaced, not ended, not followed back. */
export const isTripCurrent = (id: number): boolean => {
  const { trip } = useRecordsTripStore.getState();
  return trip?.id === id && !trip.returning;
};

/** What showing the row came to, for the trip it belongs to; a trip that was replaced or ended keeps quiet. */
export const settleRecordsTrip = (id: number, outcome: ShowOutcome): void => {
  const { trip } = useRecordsTripStore.getState();
  if (trip?.id === id) useRecordsTripStore.setState({ trip: { ...trip, outcome } });
};

/** "Back to its records" was followed: the page it leads to takes the trip. */
export const returnFromRecordsTrip = (): void => {
  const { trip } = useRecordsTripStore.getState();
  if (trip) useRecordsTripStore.setState({ trip: { ...trip, returning: true } });
};

/** The notice is dismissed, the selection it describes is gone, or the page is open again: the trip is over. */
export const endRecordsTrip = (): void => useRecordsTripStore.setState({ trip: null });

/**
 * Was this Dataset's page reached by "Back to its records"? Then it puts focus back on its table.
 * Only reads: the page ends the trip once it is open (`endRecordsTrip`), whichever way it came.
 */
export const isReturningTo = (sourceId: string): boolean => {
  const { trip } = useRecordsTripStore.getState();
  return trip !== null && trip.returning && trip.sourceId === sourceId;
};
