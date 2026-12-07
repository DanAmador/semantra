import type { QueryTextStatement } from "./queryTextTypes";

import type { Effector, PredicateOp, Source } from "@/entities/query/model/derivedQuery";

/**
 * Plain-words copy for parser rows (review M1, M2): what a lens command will do, and why a
 * command can't run, in the words a first-timer reads. The grammar's own chips and canonical
 * text stay as they are; this is only the sentence the palette row and footer show.
 */

const VERBS: Record<NonNullable<QueryTextStatement["action"]>, string> = {
  highlight: "Highlight",
  dim: "Dim",
  hide: "Hide",
  label: "Label",
  attract: "Attract",
};

const OP_WORDS: Record<PredicateOp, string> = {
  "=": "is",
  "!=": "is not",
  ">": "is more than",
  "<": "is less than",
  ">=": "is at least",
  "<=": "is at most",
  "~": "contains",
};

const isFilter = (effector: Effector): effector is Extract<Effector, { kind: "filter" }> =>
  effector.kind === "filter";

/** The nodes a source names, as a noun phrase; `label` is the parser's own label for the source. */
const target = (source: Source, label: string): string => {
  switch (source.kind) {
    case "all":
      return "every node";
    case "byKind":
      return `every ${source.nodeKind}`;
    case "byId":
      if (label === "selected") return "the selection";
      if (label.startsWith("entity:")) return label.slice("entity:".length);
      return `${source.ids.length} ${source.ids.length === 1 ? "node" : "nodes"}`;
    case "byQueryResult":
      return label.startsWith("@") ? `the results of ${label}` : "a query's results";
    case "byEdge":
      return `every node with a ${source.edgeType} link`;
    case "not":
      return `everything except ${target(source.source, "")}`;
    case "derive": {
      const filters = source.effectors.filter(isFilter);
      if (filters.length !== source.effectors.length) return label;
      const base = target(source.source, label.replace(/\[.*$/, ""));
      const where = filters.map((f) => `${f.attr} ${OP_WORDS[f.op]} ${f.value}`).join(" and ");
      return `${base} where ${where}`;
    }
    case "path":
      // The path verb's own label reads "path from A to B" or "path among X" (#238).
      if (label.startsWith("path ")) return `the ${label}`;
      return source.stops.length === 1 ? "a path between the Group's members" : `a path through ${source.stops.length} stops`;
    case "inGroup":
      return "a Group's members";
    case "byEdgeId":
    case "edgePattern":
    case "and":
    case "or":
      return label;
  }
};

/** How far a trailing neighbor step reaches, or "" when there is none. */
const reach = (effectors: readonly Effector[]): string | undefined => {
  if (effectors.length === 0) return "";
  if (effectors.length !== 1 || effectors[0]!.kind !== "neighbors") return undefined;
  const { depth } = effectors[0]!;
  return depth === 1 ? " and their neighbors" : ` and everything within ${depth} steps`;
};

/**
 * One sentence for what a runnable parser statement will do: "Highlight every node where
 * type is code", "Hide every human and their neighbors". Falls back to the parser's own label
 * for shapes it can't say plainly (set operations, arrows).
 */
export const describeStatement = (statement: QueryTextStatement): string => {
  const verb = statement.action ? VERBS[statement.action] : "Show";
  const attractSink = statement.commands.find(
    (command) => command.family === "traversal" && command.kind === "applyEffect" && command.producer?.kind === "sink"
  );
  if (attractSink) return `Pull together the nodes that match "${statement.sourceLabel}"`;
  if (!statement.source) return `${verb} ${statement.sourceLabel}`.trim();
  const tail = reach(statement.effectors);
  if (tail === undefined) return `${verb} ${statement.sourceLabel}`;
  return `${verb} ${target(statement.source, statement.sourceLabel)}${tail}`;
};

const PLAIN_DIAGNOSTICS: ReadonlyArray<[RegExp, (match: RegExpExecArray) => string]> = [
  [/^No source could be resolved\.?$/i, () => "Nothing in the scene matches that."],
  [/^Invalid predicate "(.+)"\.?$/i, (m) => `Add a comparison to "${m[1]}", like [${m[1]} = value].`],
  [/^Predicate missing attribute in /i, () => "A filter needs a property name, like [type = code]."],
  [/^No project matched/i, () => "No data source by that name."],
  [/^Source is not executable yet\.?$/i, () => "That can't run yet."],
  [/^Unknown edge type "(.+)"\.?$/i, (m) => `No link called "${m[1]}" in this scene.`],
  [/^Ambiguous edge direction/i, () => "Pick one arrow direction."],
  [/^Semantic search query must be at least/i, () => "Type at least two characters to search by meaning."],
];

/** A parser diagnostic in plain words; a message it doesn't know is returned as-is. */
export const plainDiagnostic = (message: string): string => {
  for (const [pattern, say] of PLAIN_DIAGNOSTICS) {
    const match = pattern.exec(message);
    if (match) return say(match);
  }
  return message;
};
