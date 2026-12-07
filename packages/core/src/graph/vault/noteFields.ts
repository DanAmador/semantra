import { noteRefs, wikilinkRefs, type NoteRef } from "./noteLinks";

/**
 * One note's fields, read the way the vaults we have are actually written (the spec's "The vault
 * this was designed against"): frontmatter when there is any, then the `Key: value` header lines
 * a tracker note carries instead, then its label and its kind. Pure.
 */

/** A wikilink in a frontmatter property: the key it sits under, and the ref `resolveRef` resolves. */
export interface FrontmatterLink {
  key: string;
  ref: NoteRef;
}

export interface ParsedNote {
  /**
   * Frontmatter and header keys, snake_cased. A frontmatter value is a one-line YAML scalar read as
   * YAML reads it (its quotes gone, see `unquoteScalar`), as Obsidian's parsed frontmatter gives it;
   * a header line's value is as written.
   */
  fields: Record<string, string>;
  /** The header lines' keys alone, without the frontmatter's: what the Obsidian producer layers on Obsidian's frontmatter. */
  headerFields: Record<string, string>;
  /** The first `# ` heading outside code, when there is one: the label's first choice. */
  heading?: string;
  label: string;
  kind: string;
  /** The frontmatter's `tags`, in any form Obsidian reads, each without its `#`. Inline `#tags` are refs of the body. */
  tags: string[];
  /**
   * Every wikilink written in a frontmatter property, with the property's key as written: what
   * Obsidian's `frontmatterLinks` lists. The blocker list is among them (`isBlockerKey`), and each
   * reader leaves it out, because `blockerRefs` reads it as `blocked_by` links.
   */
  frontmatterLinks: FrontmatterLink[];
  /**
   * The links written in the head lines lifted out of the body (header lines and a leading title),
   * with the key each sits under (`""` for a title). Obsidian lists them among the body's links, so
   * the readers read them as the body's: but a blocker key's, which `blockerRefs` reads as `blocked_by`.
   * Their offsets fall between a property's (-1) and the body's (0), the order they sit in the note.
   */
  headerLinks: FrontmatterLink[];
  /** The body with frontmatter, header lines, fenced code and inline code removed. */
  body: string;
  words: number;
}

/** Field names become node keys, so `Blocked by` and `blocked-by` must land on one key. */
export const snake = (key: string): string => key.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/**
 * A `Key: value` line, matched after trimming. The value is optional, so a bare `Title:` is a key
 * with nothing in it, which must not stop the header scan the way a body line does.
 */
const KEY_VALUE = /^([A-Za-z][A-Za-z0-9 _-]{0,40}):(?:[ \t]+(.+))?$/;

/** A frontmatter delimiter: exactly three dashes, trailing spaces allowed. */
const FRONTMATTER_RULE = /^---[ \t]*$/;

/**
 * An opening code fence, indented or not, in either of its two forms. A backtick opener whose rest
 * of the line holds a backtick is not one (CommonMark: a backtick fence's info string has none), so
 * ```` ```const x``` ```` is inline code, and the lines after it stay prose. See `fenceOf`.
 */
const FENCE = /^\s*(`{3,}|~{3,})/;

/** The BOM and CRLF are normalised first, so every later rule sees plain LF lines. */
export const normalise = (text: string): string => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

/**
 * Frontmatter is a top `---` block that holds at least one `key: value` line. Without one, the
 * block is prose between two rules, so it stays in the body rather than being dropped.
 */
const splitFrontmatter = (lines: string[]): { front: string[]; rest: string[] } => {
  if (lines.length === 0 || !FRONTMATTER_RULE.test(lines[0]!)) return { front: [], rest: lines };
  const close = lines.findIndex((line, index) => index > 0 && FRONTMATTER_RULE.test(line));
  if (close === -1) return { front: [], rest: lines };
  const block = lines.slice(1, close);
  if (!block.some((line) => KEY_VALUE.test(line.trim()))) return { front: [], rest: lines };
  return { front: block, rest: lines.slice(close + 1) };
};

/** A YAML comment at the end of a plain scalar: a `#` that starts the value or follows whitespace. */
const TRAILING_COMMENT = /(?:^|[ \t]+)#.*$/;

/** The escapes of a double-quoted one-line YAML scalar that are read; any other `\x` stays as written. */
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", n: "\n", t: "\t" };

/**
 * A one-line YAML scalar's value, as Obsidian's frontmatter parser gives it: a double-quoted one
 * unescapes `\"`, `\\`, `\n` and `\t`, a single-quoted one reads `''` as `'`, and a YAML comment
 * after the closing quote goes. A plain value loses a trailing comment too (`My note # draft` is
 * `My note`; a value that is only a comment is empty), where the `#` follows whitespace: `C#` and
 * `a#b` stay. A value that is not exactly one complete quoted scalar (`"a" and "b"`, an unclosed
 * quote) stays as written. Applied to frontmatter values only: a header line's `Key: value` is
 * prose, not YAML.
 */
export const unquoteScalar = (value: string): string => {
  const text = value.trim();
  const quote = text[0];
  if (quote !== '"' && quote !== "'") {
    const bare = text.replace(TRAILING_COMMENT, "");
    return bare === text ? value : bare;
  }
  let out = "";
  let at = 1;
  while (at < text.length) {
    const char = text[at]!;
    if (quote === '"' && char === "\\") {
      const next = text[at + 1];
      if (next === undefined) return value;
      out += ESCAPES[next] ?? char + next;
      at += 2;
    } else if (char === quote && quote === "'" && text[at + 1] === "'") {
      out += "'";
      at += 2;
    } else if (char === quote) {
      const rest = text.slice(at + 1);
      return rest === "" || /^[ \t]+#/.test(rest) ? out : value;
    } else {
      out += char;
      at += 1;
    }
  }
  return value;
};

/** A top-level frontmatter key: at the line's start, so not a `- ` list item, a comment or an indented continuation. */
const TOP_LEVEL_KEY = /^([^\s\-#"'[\]{}][^:]{0,80}?)[ \t]*:(?:[ \t]|$)/;

/**
 * Whether a frontmatter link's key is the blocker list: `blocked_by` as written, or as Obsidian's
 * `frontmatterLinks` keys a list item (`blocked_by.0`). `blockerRefs` reads that list as `blocked_by`
 * links, so both readers leave its links out of `links_to`.
 */
export const isBlockerKey = (key: string): boolean => snake(key.replace(/[.[].*$/, "")) === "blocked_by";

/** Which properties make `up` and `related` links (matched case-insensitively); any other property makes a `property` link. */
export interface PropertyLinkKeys {
  up?: readonly string[];
  related?: readonly string[];
}

/** The relation of a link written in the property `key` (`up`, `up.0` and `Up` are one key): `up`, `related`, or `property` labelled with the key. */
export const propertyLink = (key: string, keys: PropertyLinkKeys = {}): { relation: "up" | "related" | "property"; label?: string } => {
  const base = key.replace(/[.[].*$/, "");
  const name = snake(base);
  const has = (list: readonly string[]) => list.some((item) => snake(item) === name);
  if (has(keys.up ?? ["up"])) return { relation: "up" };
  if (has(keys.related ?? ["related"])) return { relation: "related" };
  return { relation: "property", label: base };
};

/**
 * The wikilinks of a frontmatter block, each with the property it sits under: on the key's own line,
 * in its `- ` list items, or on a continuation line. Obsidian lists a link in any property, whatever
 * the property is called. Whole-line YAML comments are not values.
 */
const frontmatterLinksOf = (front: string[]): FrontmatterLink[] => {
  const links: FrontmatterLink[] = [];
  let key = "";
  for (const line of front) {
    if (/^\s*#/.test(line)) continue;
    const top = TOP_LEVEL_KEY.exec(line);
    if (top) key = top[1]!;
    if (key === "") continue;
    // Offset -1: a property comes before the body, so a block id it names is the first in the note (R22).
    for (const ref of wikilinkRefs(top ? line.slice(top[0].length) : line)) links.push({ key, ref: { ...ref, offset: -1 } });
  }
  return links;
};

/** A top-level `tags:` key, with whatever follows it on the line. */
const TAGS_KEY = /^tags[ \t]*:(.*)$/i;
const LIST_ITEM = /^\s*-[ \t]+(.*)$/;

/**
 * The frontmatter's `tags` in each form Obsidian reads: a block list (`- a` lines), a flow list
 * (`[a, b]`), or one string split on commas and spaces. Quotes and a leading `#` go.
 */
const frontmatterTags = (front: string[]): string[] => {
  const at = front.findIndex((line) => TAGS_KEY.test(line));
  if (at === -1) return [];
  const rest = TAGS_KEY.exec(front[at]!)![1]!.trim();
  let items: string[];
  if (rest === "") {
    items = [];
    for (const line of front.slice(at + 1)) {
      const item = LIST_ITEM.exec(line);
      if (!item) break;
      items.push(item[1]!);
    }
  } else if (rest.startsWith("[")) {
    items = rest.replace(/^\[|\]$/g, "").split(",");
  } else {
    items = rest.split(/[,\s]+/);
  }
  return items
    .map((item) => item.trim().replace(/^(["'])(.*)\1$/, "$2").trim().replace(/^#/, ""))
    .filter((item) => item.length > 0);
};

/** A top-level `blocked_by:` key with nothing after it but, perhaps, a YAML comment. */
const BLOCKED_BY_KEY = /^blocked[ _-]by[ \t]*:[ \t]*(?:#.*)?$/i;

/**
 * A ticket's `blocked_by:` as a block list of frontmatter (`- "[[path|029]]"` lines), joined with
 * ", " as the Obsidian producer joins any list, so both producers hand `blockerRefs` one string.
 * `""` when the key is absent or has no items. The key's own line, when it has a value
 * (`blocked_by: 610` or a flow list), is read as any `key: value` line is.
 */
const frontmatterBlockers = (front: string[]): string => {
  const at = front.findIndex((line) => BLOCKED_BY_KEY.test(line));
  if (at === -1) return "";
  const items: string[] = [];
  for (const line of front.slice(at + 1)) {
    const item = LIST_ITEM.exec(line);
    if (!item) break;
    const text = unquoteScalar(item[1]!.trim()).trim();
    if (text.length > 0) items.push(text);
  }
  return items.join(", ");
};

/**
 * The `Key: value` lines of the head: those before the first blank line or the first `##`
 * heading, whichever comes first, skipping a leading `# ` title and blank lines before them.
 * A key with no value advances the scan but is not stored, so `Title:   ` cannot store `""`.
 */
const splitHeaderFields = (lines: string[]): { fields: Record<string, string>; from: number } => {
  const fields: Record<string, string> = {};
  let index = 0;
  let seen = false;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.startsWith("## ")) break;
    if (line.trim() === "") {
      if (seen) break;
      index += 1;
      continue;
    }
    if (line.startsWith("# ")) {
      index += 1;
      continue;
    }
    const match = KEY_VALUE.exec(line.trim());
    if (!match) break;
    const value = match[2]?.trim();
    if (value) fields[snake(match[1]!)] = value;
    seen = true;
    index += 1;
  }
  return { fields, from: index };
};

/**
 * Which lines sit inside a fenced code block, fence lines included. A fence closes only on the
 * same marker it opened with, at least as long; one left open runs to the end, as it renders.
 */
/** The marker a line opens a fence with, or "" when it opens none. */
const fenceOf = (line: string): string => {
  const match = FENCE.exec(line);
  if (!match) return "";
  const marker = match[1]!;
  return marker[0] === "`" && line.slice(match[0].length).includes("`") ? "" : marker;
};

const fencedLines = (lines: string[]): boolean[] => {
  const inside: boolean[] = [];
  let marker = "";
  for (const line of lines) {
    if (marker === "") {
      marker = fenceOf(line);
      inside.push(marker !== "");
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.length >= marker.length && trimmed === marker[0]!.repeat(trimmed.length)) marker = "";
    inside.push(true);
  }
  return inside;
};

/** Code is not prose: fenced lines and inline code go, so a `[[link]]` written as code never reads as one. */
const stripCode = (lines: string[], fenced: boolean[]): string =>
  lines.filter((_, index) => !fenced[index]).join("\n").replace(/`[^`\n]*`/g, "");

/** The label of last resort: the file's own name, without its folders or its `.md` extension. */
export const noteBasename = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export const parseNote = (path: string, text: string): ParsedNote => {
  const { front, rest } = splitFrontmatter(normalise(text).split("\n"));
  const fields: Record<string, string> = {};
  for (const line of front) {
    const match = KEY_VALUE.exec(line.trim());
    const value = match?.[2] ? unquoteScalar(match[2].trim()) : "";
    // `title: ""` is no title: Obsidian's parsed frontmatter has an empty string there, which is no field.
    if (match && value) fields[snake(match[1]!)] = value;
  }
  const blockers = frontmatterBlockers(front);
  if (blockers) fields.blocked_by = blockers;
  const header = splitHeaderFields(rest);
  Object.assign(fields, header.fields);
  const fenced = fencedLines(rest);
  const heading = rest.find((line, index) => !fenced[index] && line.startsWith("# "))?.slice(2).trim();
  // The spec's order (its section 4): the first `# ` heading, else the frontmatter or header `title`,
  // else the file's name.
  const label = heading || fields.title || noteBasename(path);
  const body = stripCode(rest.slice(header.from), fenced.slice(header.from));
  const head = rest.slice(0, header.from);
  const headLength = head.join("\n").length;
  const headerLinks: FrontmatterLink[] = [];
  let start = 0;
  for (const line of head) {
    const key = KEY_VALUE.exec(line.trim())?.[1] ?? "";
    for (const ref of noteRefs(line.replace(/`[^`\n]*`/g, ""))) {
      if (ref.kind === "md" || ref.kind === "mdEmbed" || ref.kind === "wiki" || ref.kind === "embed") {
        headerLinks.push({ key, ref: { ...ref, offset: -1 + (start + (ref.offset ?? 0)) / (headLength + 1) } });
      }
    }
    start += line.length + 1;
  }
  return {
    fields,
    headerFields: header.fields,
    ...(heading ? { heading } : {}),
    label,
    kind: snake(fields.type ?? "") || "note",
    tags: frontmatterTags(front),
    frontmatterLinks: frontmatterLinksOf(front),
    headerLinks,
    body,
    words: body.split(/\s+/).filter((word) => word.length > 0).length,
  };
};
