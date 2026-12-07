import { parseEffectorPipeline, resolveGroupText } from "./parseGrammar";
import { parsePredicateClauses, splitPredicate } from "./predicate";
import type {
  CommandChip,
  CommandSearchDocument,
  QueryTextContext,
  QueryTextDiagnostic,
  QueryTextStatement,
} from "./queryTextTypes";
import {
  GROUP_STOP_RE,
  namePathOf,
  printGroupStop,
  resolveGroupStop,
  resolveOperandSource,
  stopError,
  type StopResolution,
} from "./resolveSource";
import { type SourceResolution, weakestResolution } from "./sourceResolution";
import { blankRanges, foldNeighborCluster, tokenize } from "./tokenize";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import {
  byId,
  pathStopSources,
  pathThrough,
  type EditableAction,
  type Effector,
  type PathSource,
  type Source,
} from "@/entities/query/model/derivedQuery";

/**
 * The `path` verb (#238): a path through the Scene's graph, typed the way the query grammar prints it.
 *
 *   path <stop> [via <stop>]… to <stop> [avoiding <relation>, …] [within N hops] [all routes]
 *   path among <stop> [avoiding …] [within N hops] [all routes]
 *
 * A stop is any operand the grammar already reads (an entity pill, `entity:`, `kind:`, `@handle`,
 * a group in brackets) or a Group, `@<Grouping handle>/"<name path>"`. `→` reads as `to`. An
 * action may lead (`hide path A to B`), and effectors after it fold over the route
 * (`path A to B +1 neighbor`). {@link printPath} prints exactly this, so a query line read
 * back gives the same Source.
 */

/** `path …`, after an optional action word (`hide path A to B`, `highlight: path …`). */
const PATH_LEAD_RE = /^\s*(?:(label|highlight|dim|hide)\s*:?\s+)?path(?=\s|$)/i;

/** Whether the text is the local `path` verb. `fetch path` is the remote grammar's. */
export const isPathText = (text: string): boolean => PATH_LEAD_RE.test(text);

interface Word {
  text: string;
  start: number;
  end: number;
}

/**
 * Words at the top level: whitespace inside brackets, parentheses or quotes does not split, so
 * `(kind:A or kind:B)` and `@by-folder/"top level"` are one word each. `→` is always a word.
 */
const scanWords = (text: string, from: number): Word[] => {
  const words: Word[] = [];
  let i = from;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "→") {
      words.push({ text: ch, start: i, end: i + 1 });
      i += 1;
      continue;
    }
    const start = i;
    let depth = 0;
    let quoted = false;
    while (i < text.length) {
      const c = text[i]!;
      if (quoted) {
        if (c === '"') quoted = false;
      } else if (c === '"') {
        quoted = true;
      } else if (c === "(" || c === "[") {
        depth += 1;
      } else if ((c === ")" || c === "]") && depth > 0) {
        depth -= 1;
      } else if (depth === 0 && (/\s/.test(c) || c === "→")) {
        break;
      }
      i += 1;
    }
    words.push({ text: text.slice(start, i), start, end: i });
  }
  return words;
};

const lower = (word: Word | undefined): string => word?.text.toLowerCase() ?? "";

const isTo = (word: Word): boolean => lower(word) === "to" || word.text === "→";
const isVia = (word: Word): boolean => lower(word) === "via";
const isAllRoutes = (words: readonly Word[], i: number): boolean =>
  lower(words[i]) === "all" && /^routes?$/.test(lower(words[i + 1]));
/** A word that opens an option clause after the last stop. */
const isOption = (words: readonly Word[], i: number): boolean =>
  lower(words[i]) === "avoiding" || lower(words[i]) === "within" || isAllRoutes(words, i);
/** A word that opens an effector folded over the route: `+1 neighbor`, `not X`, `[x = y]`. */
const isEffectorStart = (word: Word): boolean =>
  /^\+\d+$/.test(word.text) ||
  /^(?:neighbors?|direct)$/i.test(word.text) ||
  /^(?:not|and|or)$/i.test(word.text) ||
  word.text.startsWith("[");
/** Where the last stop ends: the first option or effector word. */
const stopEnd = (words: readonly Word[]): number => {
  const end = words.findIndex((word, i) => isOption(words, i) || isEffectorStart(word));
  return end === -1 ? words.length : end;
};

const unquote = (raw: string): string =>
  raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;

// ── Group stops ──────────────────────────────────────────────────────────────

export { GROUP_STOP_RE, namePathOf, printGroupStop, resolveGroupStop, type StopResolution };

// ── Other stops ──────────────────────────────────────────────────────────────

/** Whether the text is one bracketed group from its first character to its last. */
const isWholeGroup = (text: string): boolean => {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0 && i < text.length - 1) return false;
    }
  }
  return depth === 0;
};

/**
 * `(entity:a or entity:b)` reads as one `byId` stop of both nodes, the way the query grammar prints a
 * stop of several nodes (a box), so it reads back to the stop it came from.
 */
const flattenIdUnion = (source: Source): Source => {
  if (source.kind !== "derive" || source.source.kind !== "byId") return source;
  const ids = [...source.source.ids];
  for (const effector of source.effectors) {
    if (effector.kind !== "or" || effector.source.kind !== "byId") return source;
    ids.push(...effector.source.ids);
  }
  return byId(ids);
};

/** An entity's label reads without its `entity:` marker in the row's words. */
const stopLabel = (label: string): string => label.replace(/^entity:/, "");

const resolveStop = (
  text: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): StopResolution => {
  const group = GROUP_STOP_RE.exec(text);
  if (group) return resolveGroupStop(group[1]!, Boolean(group[2]), group[3]!, context);

  if (isWholeGroup(text)) {
    const resolutions: SourceResolution[] = [];
    const resolved = resolveGroupText(text.slice(1, -1), (operand) => {
      const result = resolveOperandSource(operand, docs, context);
      resolutions.push(result.resolution);
      return result;
    });
    return {
      ...resolved,
      ...(resolved.source ? { source: flattenIdUnion(resolved.source) } : {}),
      label: `(${resolved.label})`,
      resolution: weakestResolution("explicit", ...resolutions),
    };
  }

  const resolved = resolveOperandSource(text, docs, context);
  return { ...resolved, label: stopLabel(resolved.label) };
};

// ── Options and effectors after the last stop ────────────────────────────────

interface PathTail {
  avoid: string[];
  maxHops?: number;
  routes?: "all";
  effectors: Effector[];
  chips: CommandChip[];
  diagnostics: QueryTextDiagnostic[];
  resolutions: SourceResolution[];
}

const parseTail = (
  sourceText: string,
  words: readonly Word[],
  docs: CommandSearchDocument[],
  context: QueryTextContext
): PathTail => {
  const tail: PathTail = { avoid: [], effectors: [], chips: [], diagnostics: [], resolutions: [] };
  const optionRanges: Array<[number, number]> = [];
  const effectorWords: Word[] = [];
  let i = 0;
  while (i < words.length) {
    const word = words[i]!;
    if (lower(word) === "avoiding") {
      let j = i + 1;
      while (j < words.length && !isOption(words, j) && !isEffectorStart(words[j]!)) j += 1;
      const listed = j > i + 1 ? sourceText.slice(words[i + 1]!.start, words[j - 1]!.end) : "";
      const relations = listed.split(",").map((part) => unquote(part.trim())).filter(Boolean);
      if (relations.length === 0) {
        tail.diagnostics.push({ severity: "error", message: "Name the links to avoid, like avoiding contains." });
      }
      const known = context.knownEdgeTypes ?? [];
      for (const relation of relations) {
        const match = known.find((type) => type.toLowerCase() === relation.toLowerCase());
        if (known.length > 0 && !match) {
          tail.diagnostics.push({ severity: "error", message: `Unknown edge type "${relation}".` });
        }
        tail.avoid.push(match ?? relation);
      }
      if (relations.length > 0) tail.chips.push({ kind: "effector", label: `avoiding ${tail.avoid.join(", ")}` });
      optionRanges.push([word.start, words[j - 1]!.end]);
      i = j;
      continue;
    }
    if (lower(word) === "within") {
      const count = words[i + 1];
      const hops = Number(count?.text);
      let end = word.end;
      if (count && Number.isInteger(hops) && hops >= 1) {
        tail.maxHops = hops;
        end = count.end;
        let j = i + 2;
        if (/^hops?$/.test(lower(words[j]))) {
          end = words[j]!.end;
          j += 1;
        }
        tail.chips.push({ kind: "effector", label: `within ${hops} ${hops === 1 ? "hop" : "hops"}` });
        optionRanges.push([word.start, end]);
        i = j;
        continue;
      }
      tail.diagnostics.push({ severity: "error", message: "Say how many links at most, like within 3 hops." });
      optionRanges.push([word.start, end]);
      i += 1;
      continue;
    }
    if (isAllRoutes(words, i)) {
      tail.routes = "all";
      tail.chips.push({ kind: "effector", label: "all routes" });
      optionRanges.push([word.start, words[i + 1]!.end]);
      i += 2;
      continue;
    }
    effectorWords.push(word);
    i += 1;
  }

  // Effectors fold in the order written; a `[…]` predicate is a filter on the route.
  const text = blankRanges(sourceText, optionRanges);
  let run: Word[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const runText = text.slice(run[0]!.start, run[run.length - 1]!.end);
    run = [];
    const pipeline = parseEffectorPipeline(runText, (operand) => {
      const resolved = resolveOperandSource(operand, docs, context);
      tail.resolutions.push(resolved.resolution);
      return resolved;
    });
    tail.effectors.push(...pipeline.effectors);
    tail.chips.push(...pipeline.chips);
    tail.diagnostics.push(...pipeline.diagnostics);
    const leftover = unreadWords(pipeline.strippedText);
    if (leftover.length > 0) {
      tail.diagnostics.push({ severity: "error", message: `"${leftover.join(" ")}" doesn't belong after a path.` });
    }
  };
  for (const word of effectorWords) {
    if (!word.text.startsWith("[")) {
      run.push(word);
      continue;
    }
    flush();
    const { effectors, diagnostics } = parsePredicateClauses(splitPredicate(word.text).clauses);
    tail.effectors.push(...effectors);
    tail.diagnostics.push(...diagnostics);
    tail.chips.push({ kind: "effector", label: word.text });
  }
  flush();
  return tail;
};

/** What an effector run left unread: anything but its neighbor clauses and set operations. */
const unreadWords = (stripped: string): string[] => {
  const tokens = tokenize(stripped);
  const read = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.type !== "neighbor") continue;
    const cluster = foldNeighborCluster(tokens, i);
    for (let k = 0; k < tokens.length; k += 1) {
      if (tokens[k]!.start >= cluster.start && tokens[k]!.end <= cluster.end) read.add(k);
    }
    i = cluster.nextIndex - 1;
  }
  return tokens.filter((_, index) => !read.has(index)).map((token) => token.text);
};

// ── The statement ────────────────────────────────────────────────────────────

interface Reading {
  stops: Array<{ words: Word[]; resolved: StopResolution }>;
  tail: PathTail;
  diagnostics: QueryTextDiagnostic[];
}

const hasError = (diagnostics: readonly QueryTextDiagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const readStops = (
  sourceText: string,
  runs: Word[][],
  tailWords: readonly Word[],
  docs: CommandSearchDocument[],
  context: QueryTextContext
): Reading => {
  const diagnostics: QueryTextDiagnostic[] = [];
  const stops = runs.map((words) => {
    if (words.length === 0) {
      const resolved = stopError("?", "A stop is missing: name a node, a kind, a query or a Group.");
      return { words, resolved };
    }
    const text = sourceText.slice(words[0]!.start, words[words.length - 1]!.end);
    return { words, resolved: resolveStop(text, docs, context) };
  });
  for (const stop of stops) diagnostics.push(...stop.resolved.diagnostics);
  const tail = parseTail(sourceText, tailWords, docs, context);
  diagnostics.push(...tail.diagnostics);
  return { stops, tail, diagnostics };
};

/** Split the words before `to` into the stops `via` separates. */
const splitVia = (words: readonly Word[]): Word[][] => {
  const runs: Word[][] = [[]];
  for (const word of words) {
    if (isVia(word)) runs.push([]);
    else runs[runs.length - 1]!.push(word);
  }
  return runs;
};

/**
 * The reading of the words after `path`. A label may hold the word "to" ("Back to Basics"), so
 * each `to` is tried in turn and the first that leaves every stop resolved wins; with none, the
 * first `to` is kept and its reasons are shown.
 */
const readPath = (
  sourceText: string,
  words: readonly Word[],
  docs: CommandSearchDocument[],
  context: QueryTextContext
): { reading: Reading; among: boolean } | { problem: string } => {
  if (lower(words[0]) === "among") {
    const rest = words.slice(1);
    if (rest.some((word) => isTo(word) || isVia(word))) {
      return { problem: "A path among one stop has no via or to." };
    }
    const end = stopEnd(rest);
    return { reading: readStops(sourceText, [rest.slice(0, end)], rest.slice(end), docs, context), among: true };
  }
  const toAt = words.flatMap((word, index) => (isTo(word) ? [index] : []));
  if (toAt.length === 0) return { problem: "Say where the path goes, like path A to B." };
  let first: Reading | undefined;
  for (const at of toAt) {
    const after = words.slice(at + 1);
    const end = stopEnd(after);
    const runs = [...splitVia(words.slice(0, at)), after.slice(0, end)];
    const reading = readStops(sourceText, runs, after.slice(end), docs, context);
    if (!hasError(reading.diagnostics)) return { reading, among: false };
    first ??= reading;
  }
  return { reading: first!, among: false };
};

export interface PathStatement {
  statement: QueryTextStatement;
  /** The text again with an ambiguous Group named outright, one per Group it may mean. */
  choices: string[];
}

/** Read `path …` text into a statement whose source is a path Source. */
export const parsePathStatement = (
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): PathStatement => {
  const lead = PATH_LEAD_RE.exec(sourceText);
  const action = ((lead?.[1]?.toLowerCase() as EditableAction | undefined) ?? "highlight");
  const words = scanWords(sourceText, lead ? lead[0].length : 0);
  const read = readPath(sourceText, words, docs, context);

  const base = {
    sourceText,
    action,
    chips: [{ kind: "effect", label: action } as CommandChip, { kind: "action", label: "path" } as CommandChip],
  };
  if ("problem" in read) {
    return {
      statement: {
        ...base,
        sourceLabel: "path",
        effectors: [],
        diagnostics: [{ severity: "error", message: read.problem }],
        commands: [],
        disabled: true,
        resolution: "explicit",
      },
      choices: [],
    };
  }

  const { reading, among } = read;
  const labels = reading.stops.map((stop) => stop.resolved.label);
  const sources = reading.stops.map((stop) => stop.resolved.source);
  const resolved = sources.every((source): source is Source => source !== undefined);
  const source: PathSource | undefined = resolved
    ? pathThrough(sources, reading.tail.avoid, {
        ...(reading.tail.maxHops !== undefined ? { maxHops: reading.tail.maxHops } : {}),
        ...(reading.tail.routes ? { routes: reading.tail.routes } : {}),
      })
    : undefined;
  const sourceLabel = among
    ? `path among ${labels[0]}`
    : `path from ${labels[0]}${labels.slice(1, -1).map((label) => ` via ${label}`).join("")} to ${labels[labels.length - 1]}`;
  const disabled = !source || hasError(reading.diagnostics);
  const effectors = reading.tail.effectors;
  const commands: QueryCommand[] =
    disabled || !source
      ? []
      : [{ family: "traversal", kind: "applyEffect", source, effectors, action, label: sourceText.trim() }];

  // An ambiguous Group offers the text again with each Group it may mean named outright.
  const ambiguous = reading.stops.find((stop) => stop.resolved.choices);
  const choices = ambiguous
    ? ambiguous.resolved.choices!.map(
        (choice) =>
          `${sourceText.slice(0, ambiguous.words[0]!.start)}${choice}${sourceText.slice(ambiguous.words[ambiguous.words.length - 1]!.end)}`
      )
    : [];

  return {
    statement: {
      ...base,
      sourceLabel,
      ...(source ? { source } : {}),
      effectors,
      diagnostics: reading.diagnostics,
      commands,
      chips: [
        ...base.chips,
        ...labels.map((label): CommandChip => ({ kind: "selector", label })),
        ...reading.tail.chips,
      ],
      disabled,
      resolution: weakestResolution(
        "explicit",
        ...reading.stops.map((stop) => stop.resolved.resolution),
        ...reading.tail.resolutions
      ),
    },
    choices,
  };
};

// ── Printing ─────────────────────────────────────────────────────────────────

const printRelation = (relation: string): string => (/[\s,"]/.test(relation) ? `"${relation}"` : relation);

/**
 * A path Source in the `path` grammar: one stop reads `among`, two or more run `to` the last with
 * `via` between; `printStop` prints each stop. The inverse of {@link parsePathStatement}.
 */
export const printPath = (path: PathSource, printStop: (stop: Source) => string): string => {
  const stops = pathStopSources(path).map(printStop);
  const route =
    stops.length <= 1
      ? `among ${stops[0] ?? "all"}`
      : `${stops[0]} ${stops
          .slice(1, -1)
          .map((stop) => `via ${stop} `)
          .join("")}to ${stops[stops.length - 1]}`;
  const options = [
    path.avoid && path.avoid.length > 0 ? `avoiding ${path.avoid.map(printRelation).join(", ")}` : "",
    path.maxHops !== undefined ? `within ${path.maxHops} ${path.maxHops === 1 ? "hop" : "hops"}` : "",
    path.routes === "all" ? "all routes" : "",
  ].filter(Boolean);
  return ["path", route, ...options].join(" ");
};
