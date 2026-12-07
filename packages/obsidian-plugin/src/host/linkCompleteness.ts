// packages/obsidian-plugin/src/host/linkCompleteness.ts
import type { VaultIndexSnapshot } from "@semantra/core";

export interface LinkCheck {
  notes: number;
  /** Note-to-note pairs Obsidian resolved (what its graph view draws between notes). */
  expected: number;
  found: number;
  /** The first 20 pairs Obsidian has and the snapshot lacks. */
  missing: [string, string][];
  /** Pairs the snapshot has and Obsidian lacks. */
  extra: number;
}

const isNote = (path: string) => /\.md$/i.test(path);
const pair = (source: string, target: string) => `${source}\n${target}`;

/**
 * Does the snapshot carry every link Obsidian resolved (ticket 014)? Compares note-to-note pairs of
 * `metadataCache.resolvedLinks` with the snapshot's refs. Self links (a `[[#Heading]]` in its own
 * note, which `resolvedLinks` counts under the note's own path) are left out on both sides, as the
 * bundle drops them (`assembleVault`) and the graph view draws none. Pure.
 */
export const linkCompleteness = (
  resolvedLinks: Record<string, Record<string, number>>,
  snapshot: VaultIndexSnapshot,
): LinkCheck => {
  const expected = new Set<string>();
  for (const [source, targets] of Object.entries(resolvedLinks)) {
    if (!isNote(source)) continue;
    for (const target of Object.keys(targets)) if (isNote(target) && target !== source) expected.add(pair(source, target));
  }
  const actual = new Set<string>();
  for (const note of snapshot.notes) {
    for (const ref of note.refs) if (ref.target !== note.path) actual.add(pair(note.path, ref.target));
  }
  const missing = [...expected].filter((key) => !actual.has(key));
  return {
    notes: snapshot.notes.length,
    expected: expected.size,
    found: expected.size - missing.length,
    missing: missing.slice(0, 20).map((key) => key.split("\n") as [string, string]),
    extra: [...actual].filter((key) => !expected.has(key)).length,
  };
};

/** The Notice's words; a check that found a difference points to the console, where the pairs are (F18). */
export const linkCheckNotice = (check: LinkCheck): string => {
  const missing = check.expected - check.found;
  const words = `Links checked: ${check.found.toLocaleString("en-US")} of ${check.expected.toLocaleString("en-US")} found, ${missing.toLocaleString("en-US")} missing.`;
  return missing > 0 || check.extra > 0 ? `${words} Details in the console.` : words;
};
