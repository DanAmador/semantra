// packages/obsidian-plugin/src/host/linkPassage.ts
import type { App } from "obsidian";

import type { HostLinkPassage } from "../../../web/src/shared/host/hostPort";

import type { ObsidianRuntime } from "./indexSnapshot";

export type PassageCut = NonNullable<HostLinkPassage["body"]>;

/** Lines shown before and after the link's own line (ticket 148). */
const BEFORE = 2;
const AFTER = 8;

/** A blank line or a thematic break (the frontmatter's closing `---` too) ends a paragraph. */
const isBreak = (line: string): boolean => /^\s*(?:-{3,}\s*)?$/.test(line);

/**
 * The passage around the link at `start`..`end` (offsets in `text`): its line, up to 2 lines before
 * and 8 after, never past its paragraph, and where the link sits in the lines kept. Pure.
 */
export const cutPassage = (text: string, start: number, end: number): PassageCut => {
  const raw = text.split("\n");
  let line = 0;
  let at = 0;
  while (line < raw.length - 1 && at + raw[line]!.length + 1 <= start) {
    at += raw[line]!.length + 1;
    line += 1;
  }
  const all = raw.map((l) => l.replace(/\r$/, ""));
  let first = line;
  while (first > line - BEFORE && first > 0 && !isBreak(all[first - 1]!)) first -= 1;
  let last = line;
  while (last < line + AFTER && last < all.length - 1 && !isBreak(all[last + 1]!)) last += 1;
  const column = start - at;
  return {
    lines: all.slice(first, last + 1),
    highlight: { line: line - first, start: column, end: Math.min(all[line]!.length, column + (end - start)) },
  };
};

export interface PassageApp {
  vault: Pick<App["vault"], "getFileByPath" | "cachedRead">;
  metadataCache: Pick<App["metadataCache"], "getFileCache" | "getFirstLinkpathDest">;
}

/**
 * Where the note `source` links to the note `target`, from Obsidian's link positions and the note's
 * cached text: the first body link or embed as a passage, and the first property link's key.
 */
export const readLinkPassage = async (
  app: PassageApp,
  runtime: Pick<ObsidianRuntime, "parseLinktext">,
  source: string,
  target: string,
): Promise<HostLinkPassage | null> => {
  const file = app.vault.getFileByPath(source);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  if (!file || !cache) return null;
  const linksTarget = (link: string) =>
    app.metadataCache.getFirstLinkpathDest(runtime.parseLinktext(link).path, source)?.path === target;
  // `up.0` and `up` are one property.
  const property = cache.frontmatterLinks?.find((ref) => linksTarget(ref.link))?.key.replace(/[.[].*$/, "");
  const ref = [...(cache.links ?? []), ...(cache.embeds ?? [])]
    .filter((r) => linksTarget(r.link))
    .sort((a, b) => a.position.start.offset - b.position.start.offset)[0];
  const body = ref ? cutPassage(await app.vault.cachedRead(file), ref.position.start.offset, ref.position.end.offset) : undefined;
  if (!body && !property) return null;
  return { ...(body ? { body } : {}), ...(property ? { property } : {}) };
};
