import { countLineEnds } from "./jsonText";

/**
 * A file written out again whole (#205), off the main thread: `fileText.worker.ts` serves these
 * tasks through `fileTextRunner.ts`, and where there is no Worker the runner calls them in this
 * thread. What a Dataset's page needs of the whole text: its size and its lines while Files shows,
 * and the file itself only when it is downloaded, so a 9 MB file's text is never kept for show.
 * Nothing here may touch a store, the DOM or React: the Worker imports it.
 */

/** A file written out again, measured: its size in bytes (UTF-8, as saved) and its lines. */
export interface WrittenSize {
  bytes: number;
  lines: number;
}

/** `json` as `JSON.stringify(json, null, 2)` writes it: two spaces to a step. */
const textOf = (json: unknown): string => JSON.stringify(json, null, 2) ?? "";

/** How many bytes a text takes in UTF-8, without encoding it. */
export const utf8Length = (text: string): number => {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && at + 1 < text.length) {
      const next = text.charCodeAt(at + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        // A pair of surrogates is one character of four bytes.
        bytes += 4;
        at += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
};

export const fileTextTasks = {
  /** The file written out again, measured: what Files says of it. The text is dropped after. */
  measure: (input: { json: unknown }): WrittenSize => {
    const text = textOf(input.json);
    return { bytes: utf8Length(text), lines: text === "" ? 0 : countLineEnds(text) + 1 };
  },
  /** The file written out again, to save: a JSON file, two spaces to a step. */
  writeOut: (input: { json: unknown }): Blob => new Blob([textOf(input.json)], { type: "application/json" }),
};
