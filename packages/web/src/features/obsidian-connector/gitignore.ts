/**
 * The dropped folder's root `.gitignore`, as far as a folder walk needs it: blank lines, `#` comments,
 * `dir/` (a folder only), `*`, `?` and `**` globs, a leading `/` (anchored to the root) and `!` (take
 * back). A pattern with a slash anywhere but its end is anchored to the root; one without matches a
 * name at any depth. Nothing else of gitignore is read (no character classes, no nested files).
 * Pure: no IO, so a test needs no folder.
 */

/**
 * Graphify's output folder, never ignored by a `.gitignore`, at any depth, nor anything in it. Graphify's own
 * advice is to gitignore it, so a repository that took the advice would hide from a folder drop the one folder
 * Semantra is built to read (its `graph.json`).
 */
export const GRAPHIFY_OUTPUT = "graphify-out";

/** Whether the path is Graphify's output folder or lies inside one. */
const inGraphifyOutput = (path: string, isDir: boolean): boolean => {
  const segments = path.split("/");
  const folders = isDir ? segments : segments.slice(0, -1);
  return folders.includes(GRAPHIFY_OUTPUT);
};

interface Rule {
  pattern: RegExp;
  negated: boolean;
  /** The pattern ended in a slash: it names a folder, never a file. */
  foldersOnly: boolean;
}

/** A glob as the regular expression of its slash-separated path. */
const globToRegExp = (glob: string, anchored: boolean): RegExp => {
  let source = "";
  for (let at = 0; at < glob.length; at++) {
    const char = glob[at]!;
    if (char === "*" && glob[at + 1] === "*") {
      const before = at === 0 || glob[at - 1] === "/";
      const after = glob[at + 2];
      if (before && after === "/") {
        // "**/": any number of folders, none included.
        source += "(?:.*/)?";
        at += 2;
      } else if (before && after === undefined) {
        // A trailing "/**": everything inside.
        source += ".*";
        at += 1;
      } else {
        source += "[^/]*";
        at += 1;
      }
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else if (char === "\\" && at + 1 < glob.length) source += glob[++at]!.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    else source += char.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${source}$`);
};

const ruleOf = (line: string): Rule | null => {
  let text = line.replace(/\r$/, "").replace(/(?<!\\)\s+$/, "");
  if (text === "" || text.startsWith("#")) return null;
  const negated = text.startsWith("!");
  if (negated) text = text.slice(1);
  const foldersOnly = text.endsWith("/");
  if (foldersOnly) text = text.slice(0, -1);
  if (text === "") return null;
  // A slash at the start or in the middle ties the pattern to the root; one at the end does not.
  const anchored = text.includes("/");
  if (text.startsWith("/")) text = text.slice(1);
  return { pattern: globToRegExp(text, anchored), negated, foldersOnly };
};

/** The matcher for one `.gitignore`'s text: compile once, ask for every path of a walk. */
export const gitignoreOf = (text: string): ((path: string, isDir: boolean) => boolean) => {
  const rules = text.split("\n").flatMap((line) => ruleOf(line) ?? []);
  if (rules.length === 0) return () => false;
  // The last line that matches decides, for the path or for the folder it sits in.
  const decided = (path: string, isDir: boolean): boolean => {
    let ignored = false;
    for (const rule of rules) {
      if ((isDir || !rule.foldersOnly) && rule.pattern.test(path)) ignored = !rule.negated;
    }
    return ignored;
  };
  return (path, isDir) => {
    if (inGraphifyOutput(path, isDir)) return false;
    const segments = path.split("/");
    // A file inside an ignored folder is ignored whatever a later line says: git never looks inside it.
    for (let end = 1; end < segments.length; end++) {
      if (decided(segments.slice(0, end).join("/"), true)) return true;
    }
    return decided(path, isDir);
  };
};

/** Whether the `.gitignore` text ignores `path` (vault-relative, forward slashes); `isDir` says it is a folder. */
export const ignores = (text: string, path: string, isDir: boolean): boolean => gitignoreOf(text)(path, isDir);
