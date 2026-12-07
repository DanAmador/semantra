/**
 * A file written out again, a piece at a time (#205): the text `JSON.stringify(value, null, 2)`
 * gives, produced only as far as it is read. A Dataset's page shows a file's first 64 KB, then the
 * next on request, so a 9 MB file never has to be written whole on the main thread to show its
 * start. Pure: no DOM, no store. The whole file, for its size, its lines and the download, is
 * written on a Worker (`fileTextTasks.ts`).
 */

/** How far a file shows at a time: 64 KB of its text, counted in characters, cut at a line's end. */
export const CHUNK_SIZE = 64 * 1024;

/** One step of indentation: two spaces, as the download writes it. */
const STEP = "  ";

type Frame =
  | { type: "array"; items: readonly unknown[]; index: number; indent: string }
  | { type: "object"; record: Readonly<Record<string, unknown>>; keys: string[]; index: number; indent: string };

/** What `JSON.stringify` calls on a value before it writes it (a date's `toJSON`). */
const prepared = (value: unknown, key: string): unknown => {
  if (value !== null && typeof value === "object") {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return (toJSON as (key: string) => unknown).call(value, key);
  }
  return value;
};

/** Written by `JSON.stringify`: an object's property with any other value is left out, an array's item is `null`. */
const writable = (value: unknown): boolean =>
  value !== undefined && typeof value !== "function" && typeof value !== "symbol";

export interface JsonTextWriter {
  /**
   * At least `size` more characters of the text, or what is left of it; "" once it is all given
   * out. A step may run past `size` by one value.
   */
  next: (size: number) => string;
  /** Whether the whole text has been given out. */
  readonly done: boolean;
}

/**
 * Writes `value` as `JSON.stringify(value, null, 2)` does, on demand: its pieces joined are that
 * text exactly. A value `JSON.stringify` writes nothing for (a function, `undefined`) gives no
 * text. Members are written from an explicit stack, so a deep file needs no deep call stack.
 */
export const jsonTextWriter = (value: unknown): JsonTextWriter => {
  const stack: Frame[] = [];
  let started = false;
  let done = false;

  /** Writes a value where it stands: a scalar whole, a container's opening (its members follow). */
  const open = (raw: unknown, key: string, indent: string, push: (text: string) => void) => {
    const item = prepared(raw, key);
    if (item === null || typeof item !== "object") {
      // What `JSON.stringify` writes for it; a function or `undefined` in an array is null.
      push(writable(item) ? (JSON.stringify(item) ?? "null") : "null");
      return;
    }
    if (Array.isArray(item)) {
      if (item.length === 0) push("[]");
      else {
        push("[");
        stack.push({ type: "array", items: item, index: 0, indent });
      }
      return;
    }
    const record = item as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).filter((name) => writable(prepared(record[name], name)));
    if (keys.length === 0) push("{}");
    else {
      push("{");
      stack.push({ type: "object", record, keys, index: 0, indent });
    }
  };

  const next = (size: number): string => {
    if (done) return "";
    const out: string[] = [];
    let length = 0;
    const push = (text: string) => {
      out.push(text);
      length += text.length;
    };
    if (!started) {
      started = true;
      if (!writable(prepared(value, ""))) {
        done = true;
        return "";
      }
      open(value, "", "", push);
    }
    while (length < size) {
      const frame = stack.at(-1);
      if (!frame) break;
      const inner = frame.indent + STEP;
      if (frame.type === "array") {
        if (frame.index < frame.items.length) {
          const index = frame.index;
          frame.index += 1;
          push(`${index === 0 ? "\n" : ",\n"}${inner}`);
          open(frame.items[index], String(index), inner, push);
          continue;
        }
        push(`\n${frame.indent}]`);
      } else {
        if (frame.index < frame.keys.length) {
          const name = frame.keys[frame.index]!;
          frame.index += 1;
          push(`${frame.index === 1 ? "\n" : ",\n"}${inner}${JSON.stringify(name)}: `);
          open(frame.record[name], name, inner, push);
          continue;
        }
        push(`\n${frame.indent}}`);
      }
      stack.pop();
    }
    if (stack.length === 0) done = true;
    return out.join("");
  };

  return {
    next,
    get done() {
      return done;
    },
  };
};

/** Counts the line ends in a text. */
export const countLineEnds = (text: string): number => {
  let count = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count += 1;
  return count;
};

/** How many lines a text shows: one more than its line ends, unless it ends on one. */
export const linesIn = (text: string): number =>
  text === "" ? 0 : countLineEnds(text) + (text.endsWith("\n") ? 0 : 1);

/** One chunk of a file written out again, as its viewer shows it. */
export interface TextChunk {
  text: string;
  /** It ends the file: there is no next chunk. */
  last: boolean;
}

export interface TextChunks {
  /** The next chunk of about `size` characters, ended at a line's end where there is one; null past the end. */
  next: (size?: number) => TextChunk | null;
}

/**
 * A file's text in chunks for its viewer: each about `size` characters (64 KB), cut after the last
 * line that fits, so a chunk shows whole lines and the next starts on a line of its own. A file
 * that fits in one chunk is that chunk, whole. When whole lines would fill less than half a chunk
 * (a long line near the top, an embedded buffer), the chunk is cut where it ends instead, in the
 * middle of that line, which goes on in the next: a chunk is never nearly empty.
 */
export const textChunks = (value: unknown): TextChunks => {
  const writer = jsonTextWriter(value);
  let carry = "";
  let ended = false;
  return {
    next: (size = CHUNK_SIZE) => {
      if (ended) return null;
      let text = carry;
      // One character more than a chunk holds, to know whether the text ends inside it.
      while (!writer.done && text.length <= size) text += writer.next(size + 1 - text.length);
      if (text.length <= size) {
        ended = true;
        carry = "";
        return { text, last: true };
      }
      const lineEnd = text.lastIndexOf("\n", size - 1);
      const cut = lineEnd >= 0 && lineEnd + 1 >= size / 2 ? lineEnd + 1 : size;
      carry = text.slice(cut);
      return { text: text.slice(0, cut), last: false };
    },
  };
};
