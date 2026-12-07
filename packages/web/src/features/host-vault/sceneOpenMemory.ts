import { now } from "@/shared/lib/deterministicClock";

/**
 * How long an open asked for in the Scene is remembered as the cause of the note that becomes the
 * open one next. Opening a note is asynchronous in the host, but not this slow: a note that becomes
 * the open one later than this was opened some other way.
 */
const OPEN_MEMORY_MS = 3_000;

let opened: { path: string; at: number } | null = null;

/** The Scene just asked the host to open this note (its Explore menu or the Inspector). */
export const markOpenedFromScene = (path: string): void => {
  opened = { path, at: now() };
};

/**
 * Whether `path` became the open note because the Scene opened it a moment ago. Taking it spends
 * the memory: the same note opened from the editor later is an ordinary change of the open note.
 */
export const takeOpenedFromScene = (path: string): boolean => {
  const fromScene = opened !== null && opened.path === path && now() - opened.at < OPEN_MEMORY_MS;
  opened = null;
  return fromScene;
};

/** For tests: forget any open the Scene asked for. */
export const forgetSceneOpen = (): void => {
  opened = null;
};
