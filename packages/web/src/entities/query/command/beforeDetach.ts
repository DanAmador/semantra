/**
 * What leaves the Scene with a source. A Dataset tied to another (a file opened under one of a
 * folder's file nodes, 065) must go with it, and before it: its links would keep the other's node in
 * the brain once that source's own nodes are gone. Whoever ties them registers here (the Obsidian
 * Connector, which opens the files), and every detach asks each listener which sources are tied to the
 * one leaving, without `entities/` importing a feature. As `importedConnector/fileNodes.ts`.
 *
 * The answer is synchronous on purpose (093): the detach takes every tied source's Queries out in one
 * pass, which is one step of the query history, so one Cmd+Z brings all of them back.
 */

type TiedSources = (sourceId: string) => readonly string[];

const listeners = new Set<TiedSources>();

/** Names, for every detach, the sources tied to the one leaving; returns how to take it back. */
export const registerTiedSources = (listener: TiedSources): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * The sources tied to `sourceId`, from every registered listener, each once. One that throws is logged
 * and the rest still answer: whatever it could not name, the source itself must still be able to leave.
 */
export const tiedSourcesOf = (sourceId: string): string[] => {
  const tied = new Set<string>();
  for (const listener of [...listeners]) {
    try {
      for (const id of listener(sourceId)) tied.add(id);
    } catch (error) {
      console.warn("[detach] what is tied to a source could not be named", sourceId, error);
    }
  }
  return [...tied];
};
