/**
 * The refs a note's body carries, and what each one points at. Pure, and deliberately broader
 * than Obsidian's own conventions: the vault this was written for has no wikilinks and no tags,
 * only markdown links, `#NNN` cross-references and `Blocked by:` lines (the spec's §4).
 */

export type NoteRefKind = "md" | "mdEmbed" | "wiki" | "embed" | "number" | "tag" | "blocker";

export interface NoteRef {
  kind: NoteRefKind;
  /** As written, before resolution: a relative path, a basename, a number or a tag name. */
  target: string;
  /** What followed the target's `#`, with it: "#Heading" or "#^block". */
  subpath?: string;
  /**
   * Where the ref starts in the body. `noteRefs` sorts by kind, not by position; this is what lets a
   * reader take "the first" of a kind-mixed set in document order, as Obsidian's own `cache.links` is.
   */
  offset?: number;
}

export interface VaultIndex {
  byPath: ReadonlySet<string>;
  /** Lower-cased basename (no extension) to every path that has it, shortest first. */
  byBasename: ReadonlyMap<string, readonly string[]>;
  /** A leading `NNN-` of a basename to every path that has it, shortest first. */
  byNumber: ReadonlyMap<string, readonly string[]>;
}

/*
 * Every inner class below is bounded three ways: no newline, no bracket, and a capped length. A
 * note's text is untrusted (any file in the folder), and an unbounded `[^\]]+` retried from every
 * `[[` of a body that never closes one is quadratic: 120 KB of `[[a` held the main thread for six
 * seconds. Every match starts at a bracket, and no inner class can run past the next one, so no
 * character is scanned from more than a couple of starts and the scan is linear in the body. No real
 * link is longer than the caps or spans a line, and a note's name cannot hold a bracket in a link
 * Obsidian writes; the one loss is a markdown link whose text nests brackets (`[a [b]](x.md)`).
 */
const EMBED = /!\[\[([^[\]\n]{1,500})\]\]/g;
const WIKI = /(?<!!)\[\[([^[\]\n]{1,500})\]\]/g;
const MD = /(?<!!)\[[^[\]\n]{0,500}\]\(([^)[\]\s]{1,1000})\)/g;
const MD_EMBED = /!\[[^[\]\n]{0,500}\]\(([^)[\]\s]{1,1000})\)/g;
/**
 * A `#NNN` reference, after a line start, a space, or the marks a number is written inside:
 * `(#610)`, `· #610`, `**#610**`, `_#610_`, `[#610]`, `"#610"`, `'#610'`. It ends where no letter or
 * digit follows; not at `\b`, which an underscore (a word character) would defeat in `_#610_`.
 */
const NUMBER = /(?:^|[\s(·*_["'[])#(\d{1,6})(?![0-9A-Za-z])/g;
const TAG = /(?:^|[\s(])#([A-Za-z][\w/-]*)/g;
const BLOCKED = /^Blocked by:[ \t]*(.+)$/gm;

/**
 * A markdown link's `(target)`. Its target is an address, not prose: `[jump](#610-notes)` names
 * a heading, and must not read as a number or a tag, so the number and tag scans skip it. Bounded
 * like the link scans above, for the same reason.
 */
const LINK_TARGET = /\]\([^)[\]\n]{0,1000}\)/g;

/** The block id of a `#^id` subpath (without the `#^`), or `undefined` for a heading, an empty block or none. */
export const blockOf = (subpath: string | undefined): string | undefined =>
  subpath !== undefined && subpath.length > 2 && subpath.startsWith("#^") ? subpath.slice(2) : undefined;

/** A target and what follows its `#`, with it. */
const splitSubpath = (raw: string): { target: string; subpath?: string } => {
  const at = raw.indexOf("#");
  return at === -1 ? { target: raw } : { target: raw.slice(0, at), subpath: raw.slice(at) };
};

/** A wikilink's target and its heading or block, with the alias dropped. */
const wikiParts = (raw: string): { target: string; subpath?: string } => {
  const { target, subpath } = splitSubpath(raw.split("|")[0]!);
  return { target: target.trim(), subpath };
};

/**
 * The ticket numbers a blocker list names: "610, 611" or "#610 #611" -> ["610", "611"]. One
 * parse of a blocker list, shared by the body scan here and by readVault, which reads the same
 * list from a note's `blocked_by` header field (Task 1 lifts header lines out of the body).
 */
export const blockerNumbers = (value: string): string[] =>
  value
    .split(/[,\s]+/)
    // A list ends a sentence often enough: "3, 4." names 4, and "(see 5)" names 5.
    .map((part) => part.replace(/[.,;:)]+$/, ""))
    .filter((part) => /^#?\d{1,6}$/.test(part))
    .map((part) => part.replace("#", ""));

/** A wikilink inside a blocker list, bounded like the scans above. */
const LISTED_WIKILINK = /\[\[([^[\]\n]{1,500})\]\]/g;

/**
 * The wikilinks written in a text, as refs `resolveRef` resolves exactly as a body's wikilinks:
 * `[[target]]`, `[[target|alias]]` and `[[target#heading]]` (or `#^block`).
 */
export const wikilinkRefs = (text: string): NoteRef[] => {
  const refs: NoteRef[] = [];
  for (const match of text.matchAll(LISTED_WIKILINK)) {
    const { target, subpath } = wikiParts(match[1]!);
    if (target.length > 0) refs.push({ kind: "wiki", target, ...(subpath ? { subpath } : {}) });
  }
  return refs;
};

/**
 * The notes a blocker list names, as refs `resolveRef` can resolve: the wikilinks in it (a ticket's
 * `blocked_by` frontmatter list in the owner's vault: `"[[wayfinder/x/issues/029 Title|029]]"`, which
 * names the ticket by its path) and the ticket numbers outside them (`Blocked by: 610, 611`). The
 * numbers are read off the text with the wikilinks taken out, so an alias such as `|ticket 29` is
 * not one. Shared by `readVault` and `readObsidianIndex`, which both read the list from the note's
 * `blocked_by` field.
 */
export const blockerRefs = (value: string): NoteRef[] => {
  const refs = wikilinkRefs(value);
  for (const number of blockerNumbers(value.replace(LISTED_WIKILINK, " "))) refs.push({ kind: "blocker", target: number });
  return refs;
};

export const noteRefs = (body: string): NoteRef[] => {
  const refs: NoteRef[] = [];
  const push = (kind: NoteRefKind, target: string, subpath?: string, offset?: number) => {
    if (target.length === 0) return;
    refs.push({ kind, target, ...(subpath ? { subpath } : {}), ...(offset === undefined ? {} : { offset }) });
  };
  const markdown = (pattern: RegExp, kind: "md" | "mdEmbed") => {
    for (const match of body.matchAll(pattern)) {
      // The fragment after `#` names a heading or a block in the note, not a different note.
      const { target, subpath } = splitSubpath(match[1]!);
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      if (!/\.md$/i.test(target)) continue;
      push(kind, target, subpath, match.index);
    }
  };
  markdown(MD, "md");
  markdown(MD_EMBED, "mdEmbed");
  for (const match of body.matchAll(WIKI)) {
    const { target, subpath } = wikiParts(match[1]!);
    push("wiki", target, subpath, match.index);
  }
  for (const match of body.matchAll(EMBED)) {
    const { target, subpath } = wikiParts(match[1]!);
    push("embed", target, subpath, match.index);
  }
  // A `Blocked by: #610` line is a blocker, read below; left in, its `#610` would also read as a
  // `refers_to`, one ref made twice.
  const prose = body.replace(BLOCKED, "").replace(LINK_TARGET, "]");
  for (const match of prose.matchAll(NUMBER)) push("number", match[1]!);
  for (const match of prose.matchAll(TAG)) push("tag", match[1]!);
  for (const match of body.matchAll(BLOCKED)) {
    for (const number of blockerNumbers(match[1]!)) push("blocker", number);
  }
  // In the order the test expects: by kind, then by where each was found.
  const order: NoteRefKind[] = ["md", "mdEmbed", "wiki", "embed", "number", "tag", "blocker"];
  return refs.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
};

const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export const indexVault = (paths: readonly string[]): VaultIndex => {
  const byBasename = new Map<string, string[]>();
  const byNumber = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, path: string) => {
    const paths = map.get(key) ?? [];
    paths.push(path);
    map.set(key, paths);
  };
  for (const path of paths) {
    const name = basename(path);
    add(byBasename, name.toLowerCase(), path);
    const number = /^(\d{1,6})-/.exec(name)?.[1];
    if (number) add(byNumber, number, path);
  }
  // Shortest path first, then alphabetical: an ambiguous basename resolves the same way every run.
  const shortestFirst = (map: Map<string, string[]>) => {
    for (const paths of map.values()) paths.sort((a, b) => a.length - b.length || a.localeCompare(b));
  };
  shortestFirst(byBasename);
  shortestFirst(byNumber);
  return { byPath: new Set(paths), byBasename, byNumber };
};

/** `a/b/../c.md` from `a/x.md` -> `a/c.md`. */
const joinFrom = (fromPath: string, relative: string): string => {
  const parts = fromPath.split("/").slice(0, -1);
  for (const part of relative.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
};

/**
 * A markdown link's target, percent-decoded. A malformed escape such as `%E0%A4%A` makes
 * decodeURIComponent throw, and one bad link must not abort a whole vault read, so the raw
 * target stands in: it then simply fails to resolve, like any other dangling link.
 */
const decodeTarget = (target: string): string => {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
};

/**
 * The node id a ref points at, or `null` when nothing in the vault answers it. `readVault` resolves
 * every link here, so a bare name that two notes share goes to the shortest path (then the
 * alphabetically first): the way Obsidian picks a bare-name link when no note is closer. The plugin
 * has Obsidian's own answer for a link it resolved and uses it (`readObsidianIndex`); this stays its
 * fallback, and with duplicate names the two readers may differ (ticket 056).
 */
export const resolveRef = (ref: NoteRef, fromPath: string, index: VaultIndex): string | null => {
  if (ref.kind === "tag") return `tag:${ref.target}`;
  if (ref.kind === "md" || ref.kind === "mdEmbed") {
    // In the order Obsidian writes them. Relative to the linking note first; then from the vault's
    // root, which is Obsidian's "absolute path in vault" format; then, for a bare file name only, by
    // basename, which is its DEFAULT "shortest path when possible" format (`[x](Note.md)` from
    // anywhere). The basename must be UNIQUE: two `map.md` (the vault has one per map) leave a bare
    // `map.md` naming neither, and a guess would be a wrong edge, not a dropped one. A target with
    // a folder in it that resolves neither way is dangling, and resolves to nothing.
    const target = decodeTarget(ref.target);
    const joined = joinFrom(fromPath, target);
    if (index.byPath.has(joined)) return joined;
    const fromRoot = target.replace(/^\/+/, "");
    if (index.byPath.has(fromRoot)) return fromRoot;
    if (target.includes("/")) return null;
    const named = index.byBasename.get(basename(target).toLowerCase());
    return named?.length === 1 ? named[0]! : null;
  }
  if (ref.kind === "number" || ref.kind === "blocker") return index.byNumber.get(ref.target)?.[0] ?? null;
  const target = ref.target.replace(/\.md$/i, "");
  if (index.byPath.has(`${target}.md`)) return `${target}.md`;
  return index.byBasename.get(basename(target).toLowerCase())?.[0] ?? null;
};
