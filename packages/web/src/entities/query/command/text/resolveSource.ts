import Fuse, { type IFuseOptions } from "fuse.js";

import {
  exactEntityDocuments,
  searchCommandDocuments,
  selectedSource,
  searchEntityDocuments,
} from "./commandIndex";
import { splitEntityRef } from "./entityRef";
import { parsePredicateClauses, splitPredicate } from "./predicate";
import type {
  CommandGroup,
  CommandSearchDocument,
  QueryTextContext,
  QueryTextDiagnostic,
} from "./queryTextTypes";
import { type SourceResolution, weakestResolution } from "./sourceResolution";
import { EFFECT_SYNONYM_VERB_SOURCE, stripLeadingEffectSynonym } from "./structuralVerbs";
import { foldNeighborCluster, tokenize } from "./tokenize";

import {
  all,
  byEdge,
  byId,
  byKind,
  byQueryResult,
  derive,
  edgePattern,
  inGroup,
  type EditableAction,
  type Source,
  type SourceDirection,
} from "@/entities/query/model/derivedQuery";
import { normalizeForCompare as normalize, normalizeWhitespace } from "@/shared/lib/formatting";

// Building a Fuse index is O(docs); cache the two index shapes keyed by the stable
// `buildCommandDocuments` array so keystrokes reuse them (a new context gets fresh indices).
interface ParseFuses {
  best: Fuse<CommandSearchDocument>;
  ranked: Fuse<CommandSearchDocument>;
}
const parseFusesCache = new WeakMap<CommandSearchDocument[], ParseFuses>();

const parseFuses = (docs: CommandSearchDocument[]): ParseFuses => {
  const cached = parseFusesCache.get(docs);
  if (cached) return cached;
  const best = new Fuse(docs, {
    keys: ["label", "value", "aliases", "terms", "group"],
    includeScore: true,
    includeMatches: true,
    threshold: 0.35,
    ignoreLocation: true,
    useExtendedSearch: true,
    useTokenSearch: true,
  } as IFuseOptions<CommandSearchDocument>);
  const ranked = new Fuse(docs, {
    keys: [
      { name: "label", weight: 0.38 },
      { name: "value", weight: 0.3 },
      { name: "aliases", weight: 0.27 },
      { name: "terms", weight: 0.05 },
    ],
    includeScore: true,
    includeMatches: true,
    threshold: 0.35,
    ignoreLocation: true,
    useExtendedSearch: true,
    useTokenSearch: true,
  } as IFuseOptions<CommandSearchDocument>);
  const fuses = { best, ranked };
  parseFusesCache.set(docs, fuses);
  return fuses;
};

export const EFFECT_WORDS: EditableAction[] = ["label", "highlight", "dim", "hide", "attract"];

/** `^<effect-verb>\b` — strips a leading effect verb (`dim`, `highlight`, …), or a synonym of one (`match`). */
const EFFECT_PREFIX_RE = new RegExp(
  `^(?:(?:${EFFECT_WORDS.join("|")})\\b|${EFFECT_SYNONYM_VERB_SOURCE})`,
  "i"
);

// A `@handle` anchored to start/whitespace (so `foo@bar` is not a ref).
const HANDLE_RE = /(?:^|\s)@([A-Za-z0-9_-]+)/;

const stripKnownPrefixes = (text: string): string =>
  normalizeWhitespace(
    text
      .replace(/\b(kind|entity|has):("[^"]+"|\S+)/gi, " ")
      .replace(/\+\d+\s*(hop|hops|neighbor|neighbors)\b/gi, " ")
      .replace(/\b(direct\s+)?neighbors?\b/gi, " ")
      .replace(/\bpath\s+between\b/gi, " ")
  );

const quotedOrToken = (raw: string): string =>
  raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;

const readOption = (text: string, key: string): string | null => {
  const match = text.match(new RegExp(`\\b${key}:("[^"]+"|\\S+)`, "i"));
  return match?.[1] ? quotedOrToken(match[1]) : null;
};

export const findDoc = (
  docs: CommandSearchDocument[],
  group: CommandSearchDocument["group"],
  value: string
): CommandSearchDocument | null => {
  const needle = normalize(value);
  return (
    docs.find(
      (doc) =>
        doc.group === group &&
        (normalize(doc.value) === needle ||
          normalize(doc.label) === needle ||
          doc.aliases.some((alias) => normalize(alias) === needle))
    ) ?? null
  );
};

/** Levenshtein (edit) distance between two strings. Also ranks `group by` key typos (`groupingGrammar.ts`). */
export const editDistance = (a: string, b: string): number => {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[m]![n]!;
};

/**
 * A fuzzy nodeKind match only counts when `value` is a near-typo of the candidate's own
 * label/value/alias: normalized edit distance (Levenshtein distance divided by the longer
 * string's length) at or below this floor. Fuse's own relevance score can't tell them apart —
 * "persn" (a real typo of "person", ratio 0.17) and "sum" (an unrelated fragment that happens
 * to fuzzy-match "human" through a substring-anywhere search, ratio 0.6) score in the same
 * tiny band, because `ignoreLocation`/`useTokenSearch` find a low-error alignment somewhere in
 * the text regardless of whether the words are actually related (review N1: "Dim Sum" resolved
 * "sum" to `kind:human` and dimmed the scene before Enter). 0.3 was picked from a battery of
 * real near-typos (persn/peron/persen -> person, fim -> film, contry/citty -> country/city,
 * ratios 0.14-0.25) against coincidental fragments (sum -> human, hum -> human, fan -> band,
 * ratios 0.4-0.6): every near-typo passes, every coincidence is rejected.
 */
const NODE_KIND_FUZZY_MAX_EDIT_RATIO = 0.3;

const isConfidentNodeKindMatch = (value: string, doc: CommandSearchDocument): boolean => {
  const needle = normalize(value);
  if (!needle) return false;
  const candidates = [doc.label, doc.value, ...doc.aliases].map(normalize);
  return candidates.some((candidate) => {
    if (!candidate) return false;
    const ratio = editDistance(needle, candidate) / Math.max(needle.length, candidate.length, 1);
    return ratio <= NODE_KIND_FUZZY_MAX_EDIT_RATIO;
  });
};

export const bestDoc = (
  docs: CommandSearchDocument[],
  group: CommandSearchDocument["group"],
  value: string,
  context?: QueryTextContext
): CommandSearchDocument | null => {
  if (group === "entity") {
    return context ? searchEntityDocuments(context.entities, value, 1)[0] ?? null : null;
  }
  const exact = findDoc(docs, group, value);
  if (exact) return exact;
  const fuzzy = searchCommandDocuments(parseFuses(docs).best, value, group)[0]?.item ?? null;
  if (group === "nodeKind" && fuzzy && !isConfidentNodeKindMatch(value, fuzzy)) return null;
  return fuzzy;
};

export const rankedDocs = (
  docs: CommandSearchDocument[],
  groups: CommandSearchDocument["group"][],
  value: string,
  limit = 6,
  context?: QueryTextContext
): CommandSearchDocument[] => {
  const query = value.trim();
  if (!query) return [];
  const allowed = new Set(groups);
  const seen = new Set<string>();
  const results = parseFuses(docs)
    .ranked.search(query)
    .map((result) => result.item);

  if (allowed.has("entity") && context) {
    results.push(...searchEntityDocuments(context.entities, query, limit));
  }

  return results
    .filter((doc) => allowed.has(doc.group))
    // Same nodeKind confidence floor as `bestDoc` (N1): without it, this alternate-variant
    // list ("scene/ontology fuzzy matches" `parseCommandText` offers as extra rows) surfaced
    // a runnable `dim kind:human` row for "sum" through its own, ungated Fuse search.
    .filter((doc) => doc.group !== "nodeKind" || isConfidentNodeKindMatch(query, doc))
    // N1 (round 3): selector words never fuzzy-match. "Nothing" is not "everything" and "mode"
    // is not "nodes"; a selector row is offered only when the remainder IS a selector word.
    .filter((doc) => doc.group !== "selector" || findDoc([doc], "selector", query) !== null)
    .filter((doc) => {
      if (seen.has(doc.id)) return false;
      seen.add(doc.id);
      return true;
    })
    .slice(0, limit);
};

/**
 * How `doc`, offered by {@link rankedDocs} for `query`, resolves it (see `sourceResolution.ts`):
 * a selector only ever exactly, a kind exactly or as a confident typo, an entity exactly or
 * fuzzily.
 */
export const docResolution = (doc: CommandSearchDocument, query: string): SourceResolution => {
  const exact = findDoc([doc], doc.group, query) !== null;
  switch (doc.group) {
    case "selector":
      return exact ? "explicit" : "fuzzy";
    case "nodeKind":
      return exact ? "exact" : isConfidentNodeKindMatch(query, doc) ? "typo" : "fuzzy";
    case "entity":
      return exact ? "exact" : "fuzzy";
    default:
      return "fuzzy";
  }
};

export const sourceFromDoc = (
  doc: CommandSearchDocument | null,
  context: QueryTextContext
): { source?: Source; label: string; diagnostics: QueryTextDiagnostic[] } => {
  if (!doc) {
    return {
      label: "unresolved source",
      diagnostics: [{ severity: "error", message: "No source could be resolved." }],
    };
  }
  if (doc.group === "nodeKind" && doc.nodeKind) {
    return { source: byKind(doc.nodeKind), label: `kind:${doc.nodeKind}`, diagnostics: [] };
  }
  if (doc.group === "entity" && doc.entityId) {
    return { source: byId([doc.entityId]), label: `entity:${doc.label}`, diagnostics: [] };
  }
  if (doc.group === "selector" && doc.value === "all") {
    return { source: doc.source, label: "all", diagnostics: [] };
  }
  if (doc.group === "selector" && doc.value === "selected") {
    if (context.selectedNodeIds.length === 0) {
      return {
        source: selectedSource(context),
        label: "selected",
        diagnostics: [
          { severity: "error", message: "No selected nodes are available." },
        ],
      };
    }
    return { source: selectedSource(context), label: "selected", diagnostics: [] };
  }
  return {
    label: doc.label,
    diagnostics: [{ severity: "error", message: "Source is not executable yet." }],
  };
};

interface ResolvedSource {
  source?: Source;
  label: string;
  diagnostics: QueryTextDiagnostic[];
  /** How the text named this source; see `sourceResolution.ts`. */
  resolution: SourceResolution;
}

/** {@link sourceFromDoc}, stamped with how the doc was found. */
const resolvedFrom = (
  doc: CommandSearchDocument | null,
  context: QueryTextContext,
  resolution: SourceResolution
): ResolvedSource => ({ ...sourceFromDoc(doc, context), resolution: doc ? resolution : "fuzzy" });

/**
 * The scene entity a committed `Label (Id)` pill names by id, or null. The pill is the
 * palette's printed form of a pick, so it is grammar, not a name to guess at.
 */
const pinnedEntityDoc = (
  text: string,
  context: QueryTextContext
): CommandSearchDocument | null => {
  const ref = splitEntityRef(text);
  if (!ref) return null;
  return exactEntityDocuments(context.entities, ref.id, 1)[0] ?? null;
};

/** `@by-folder/"src/utils"` (a Group by its name path) or `@by-folder/id:"g1"` (by its id). */
export const GROUP_STOP_RE = /(?:^|\s)@([^\s/"]+)\/(id:)?"([^"]*)"/i;

/** A Group's names from the outermost down (`src/utils`); its own name when that is all it has. */
export const namePathOf = (group: CommandGroup): string => group.namePath ?? group.name;

/** A Group stop as the query grammar prints it: by name path while the Group is there, else by id. */
export const printGroupStop = (handle: string, group: { namePath?: string; id: string }): string =>
  group.namePath !== undefined ? `@${handle}/"${group.namePath}"` : `@${handle}/id:"${group.id}"`;

const groupsOfLine = (context: QueryTextContext, lineId: string): readonly CommandGroup[] =>
  context.groupsOfLine?.(lineId) ?? context.groups?.filter((group) => group.groupingQueryId === lineId) ?? [];

export interface StopResolution extends ResolvedSource {
  choices?: string[];
}

export const stopError = (label: string, message: string): StopResolution => ({
  label,
  diagnostics: [{ severity: "error", message }],
  resolution: "explicit",
});

export const resolveGroupStop = (
  handle: string,
  byGroupId: boolean,
  name: string,
  context: QueryTextContext
): StopResolution => {
  const label = `@${handle}/"${name}"`;
  const named = context.namedQueries ?? [];
  const line =
    named.find((query) => query.handle.toLowerCase() === handle.toLowerCase()) ??
    named.find((query) => query.id === handle);

  if (byGroupId) {
    // The printed form of a Group that is gone: it reads back to the same stop, which finds nothing.
    const lineId = line?.id ?? handle;
    const there = groupsOfLine(context, lineId).some((group) => group.groupId === name);
    return {
      source: inGroup(lineId, name),
      label,
      diagnostics: there ? [] : [{ severity: "warning", message: `Group "${name}" is gone, so this stop finds nothing.` }],
      resolution: "explicit",
    };
  }

  if (!line) return stopError(label, `Unknown query "@${handle}".`);
  const groups = groupsOfLine(context, line.id);
  if (groups.length === 0) return stopError(label, `@${handle} has no Groups. Turn its Grouping on, or group by something first.`);
  const needle = normalize(name);
  const byPath = groups.filter((group) => normalize(namePathOf(group)) === needle);
  const matches = byPath.length > 0 ? byPath : groups.filter((group) => normalize(group.name) === needle);
  if (matches.length === 0) return stopError(label, `No Group "${name}" in @${handle}.`);
  if (matches.length > 1) {
    const choices = matches.map((group) => `@${handle}/"${namePathOf(group)}"`);
    return {
      ...stopError(label, `Several Groups are called "${name}": ${matches.map(namePathOf).join(", ")}. Pick one.`),
      choices,
    };
  }
  const group = matches[0]!;
  return { source: inGroup(line.id, group.groupId), label: namePathOf(group), diagnostics: [], resolution: "explicit" };
};

/** Extract a `@handle` (anchored to start/whitespace) from a text span. */
export const readRef = (text: string): string | null => text.match(HANDLE_RE)?.[1] ?? null;

/**
 * Resolve a `@handle` reference to a `byQueryResult(resultId)` Source against
 * `context.namedQueries`. An unknown handle disables the candidate (error
 * diagnostic) the same way other unresolved operands do.
 */
const resolveRef = (
  handle: string,
  context: QueryTextContext
): ResolvedSource => {
  const needle = handle.toLowerCase();
  const match = context.namedQueries?.find(
    (nq) => nq.handle.toLowerCase() === needle
  );
  if (!match) {
    return {
      label: `@${handle}`,
      diagnostics: [
        { severity: "error", message: `Unknown query "@${handle}".` },
      ],
      resolution: "explicit",
    };
  }
  return {
    source: byQueryResult(match.resultId),
    label: `@${match.handle}`,
    diagnostics: [],
    resolution: "explicit",
  };
};

/**
 * Resolve a `has:<edgeType>` atom to `byEdge(edgeType)`, the set of nodes incident
 * to that relationship type. An unknown type is diagnosed only when the context
 * lists known edge types; otherwise the bare type is accepted.
 */
const resolveEdge = (
  edgeType: string,
  context: QueryTextContext
): ResolvedSource => {
  const known = context.knownEdgeTypes ?? [];
  const match = known.find((e) => e.toLowerCase() === edgeType.toLowerCase());
  if (known.length > 0 && !match) {
    return {
      label: `has:${edgeType}`,
      diagnostics: [
        { severity: "error", message: `Unknown edge type "has:${edgeType}".` },
      ],
      resolution: "explicit",
    };
  }
  const resolved = match ?? edgeType;
  return { source: byEdge(resolved), label: `has:${resolved}`, diagnostics: [], resolution: "explicit" };
};

/**
 * Narrows a resolved base source by `[ … ]` predicate clauses split off its text,
 * wrapping it in `derive(base, [filter, …])` when at least one effector resolves.
 * Predicate diagnostics always merge in; an unresolved base is returned untouched.
 */
const withPredicate = (base: ResolvedSource, clauses: string[]): ResolvedSource => {
  if (clauses.length === 0) return base;
  const { effectors, diagnostics: predDiags } = parsePredicateClauses(clauses);
  const diagnostics = [...base.diagnostics, ...predDiags];
  if (!base.source || effectors.length === 0) {
    return { ...base, diagnostics };
  }
  return {
    source: derive(base.source, effectors),
    label: `${base.label}[${clauses.join(", ")}]`,
    diagnostics,
    resolution: base.resolution,
  };
};

// Tokens that begin an effector/set-op clause; the arrow pattern's right endpoint
// ends at the first of these after the edge token, so trailing effectors parse separately.
const ENDPOINT_BOUNDARY: ReadonlySet<string> = new Set([
  "neighbor",
  "depth",
  "path",
  "operator",
  "lparen",
]);

/**
 * Parses an arrow edge pattern (`A --> B`, `A -type-> B`, `A -- B`) from the raw
 * source text; returns `null` when there's no edge token so arrow-free queries fall
 * through unchanged. Runs on the RAW text so each endpoint resolves its own predicate.
 */
const parseEdgePattern = (
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): ResolvedSource | null => {
  const tokens = tokenize(sourceText);
  const edgeIndex = tokens.findIndex((t) => t.type === "edge");
  if (edgeIndex === -1) return null;
  const edgeTok = tokens[edgeIndex]!;

  const diagnostics: QueryTextDiagnostic[] = [];
  const ambiguous =
    edgeTok.text.startsWith("<") && edgeTok.text.endsWith(">");
  if (ambiguous) {
    diagnostics.push({
      severity: "error",
      message: "Ambiguous edge direction (both < and >).",
    });
  }

  const leftText = sourceText
    .slice(0, edgeTok.start)
    .replace(EFFECT_PREFIX_RE, "")
    .trim();

  // The right endpoint runs from just after the arrow up to the first boundary token (or end of string).
  const boundary = tokens
    .slice(edgeIndex + 1)
    .find((t) => ENDPOINT_BOUNDARY.has(t.type));
  const rightEnd = boundary ? boundary.start : sourceText.length;
  const rightText = sourceText.slice(edgeTok.end, rightEnd).trim();

  const from = resolveOperandSource(leftText, docs, context);
  diagnostics.push(...from.diagnostics);
  const to = rightText ? resolveOperandSource(rightText, docs, context) : undefined;
  if (to) diagnostics.push(...to.diagnostics);

  const edgeType = edgeTok.value || undefined;
  if (
    edgeType &&
    (context.knownEdgeTypes?.length ?? 0) > 0 &&
    !context.knownEdgeTypes!.some(
      (e) => e.toLowerCase() === edgeType.toLowerCase()
    )
  ) {
    diagnostics.push({
      severity: "error",
      message: `Unknown edge type "${edgeType}".`,
    });
  }

  // An arrow is only as sure as its least sure endpoint.
  const resolution = to ? weakestResolution(from.resolution, to.resolution) : from.resolution;
  if (!from.source) return { label: leftText, diagnostics, resolution };
  return {
    source: edgePattern(
      from.source,
      edgeTok.key as SourceDirection,
      edgeType,
      to?.source
    ),
    label: `${from.label} ${edgeTok.text} ${to?.label ?? ""}`.trim(),
    diagnostics,
    resolution,
  };
};

/** The synthetic `nodeKind` doc used when an explicit `kind:X` has no match. */
const syntheticKindDoc = (kind: string): CommandSearchDocument => ({
  id: `kind:${kind}`,
  group: "nodeKind",
  label: kind,
  value: kind,
  aliases: [kind],
  terms: kind,
  nodeKind: kind,
});

/**
 * The prefix ladder shared by `parseSourceBase` and `resolveOperandSourceBase`:
 * `@ref`, `has:`, `kind:`, `entity:` resolve identically in both. Returns `null`
 * when none matched, so each caller falls through to its own divergent tail.
 */
const resolvePrefixedAtom = (
  text: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): ResolvedSource | null => {
  const group = GROUP_STOP_RE.exec(text.trim());
  if (group) return resolveGroupStop(group[1]!, Boolean(group[2]), group[3]!, context);

  const ref = readRef(text);
  if (ref) return resolveRef(ref, context);

  const edge = readOption(text, "has");
  if (edge) return resolveEdge(edge, context);

  const kind = readOption(text, "kind");
  if (kind) {
    return resolvedFrom(findDoc(docs, "nodeKind", kind) ?? syntheticKindDoc(kind), context, "explicit");
  }

  const entity = readOption(text, "entity");
  if (entity) return resolvedFrom(bestDoc(docs, "entity", entity, context), context, "explicit");

  return null;
};

export const parseSource = (
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext,
  hasEffector: boolean
): ResolvedSource => {
  // A synonym verb is only a verb when grammar follows it (`match [x = y]`), and splitting the
  // predicate off first would leave a bare "match" that no longer looks like one; so it goes
  // before anything else is read.
  const text = stripLeadingEffectSynonym(sourceText);
  const edge = parseEdgePattern(text, docs, context);
  if (edge) return edge;
  const { base: baseText, clauses } = splitPredicate(text);
  const base = parseSourceBase(baseText, docs, context, hasEffector);
  // A predicate with no selector in front of it (`highlight [type = code]`, `match [x = y]`,
  // a bare `[x = y]`) narrows every node, the way a bare set-op defaults its missing positive
  // source to `all` (lane D finding 2). Only when nothing at all was left of the base: a base
  // that failed to resolve keeps its own diagnostic rather than silently widening.
  const selectorless =
    clauses.length > 0 && !base.source && base.label === "" && base.diagnostics.length === 0;
  return withPredicate(
    selectorless ? resolvedFrom(findDoc(docs, "selector", "all"), context, "explicit") : base,
    clauses
  );
};

/**
 * `text` with every neighbor clause (`+2 neighbor out`, `neighbor depth:2 dir:in`) blanked, the
 * same span the grammar folds into one effector, so only the words naming the source remain.
 * Without it, "dim human +1 neighbor in" left "human in" to resolve.
 */
const withoutNeighborClauses = (text: string): string => {
  const tokens = tokenize(text);
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.type !== "neighbor") continue;
    const cluster = foldNeighborCluster(tokens, i);
    ranges.push([cluster.start, cluster.end]);
    i = cluster.nextIndex - 1;
  }
  return ranges.reduceRight(
    (out, [start, end]) => `${out.slice(0, start)}${" ".repeat(end - start)}${out.slice(end)}`,
    text
  );
};

/** The retired `select` verb, still typed from habit (`select selected`); it leads like a verb. */
const RETIRED_SELECT_RE = /^select\b\s*/i;

/**
 * Resolves a statement's positive source, stamping how sure the text was (N1, round 3). The
 * order is the authority ladder: grammar first (`kind:`, `@handle`, a pinned `Label (Id)`, a
 * remainder that IS a selector word), then an exact kind or entity name, then guesses. A
 * guess still resolves (the row is listed and runs once picked), it just can't act unpicked.
 */
const parseSourceBase = (
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext,
  hasEffector: boolean
): ResolvedSource => {
  const prefixed = resolvePrefixedAtom(sourceText, docs, context);
  if (prefixed) return prefixed;

  const rest = withoutNeighborClauses(sourceText)
    .trim()
    .replace(EFFECT_PREFIX_RE, "")
    .replace(RETIRED_SELECT_RE, "")
    .trim();
  const pinned = pinnedEntityDoc(rest, context);
  if (pinned) return resolvedFrom(pinned, context, "explicit");

  const lower = normalize(sourceText);
  const withoutEffect = stripKnownPrefixes(normalize(rest));
  if (withoutEffect) {
    const selector = findDoc(docs, "selector", withoutEffect);
    if (selector) return resolvedFrom(selector, context, "explicit");
    const exactKind = findDoc(docs, "nodeKind", withoutEffect);
    if (exactKind) return resolvedFrom(exactKind, context, "exact");
    const exactEntity = exactEntityDocuments(context.entities, withoutEffect, 1)[0];
    if (exactEntity) return resolvedFrom(exactEntity, context, "exact");
  }

  // A selector word among other words still reads as that selector, but only as a guess:
  // "hide all quiet on the western front" is a title as often as a command.
  // Grouped (review M8): `\bselected|selection\b` read as "\bselected" OR "selection\b", so
  // "Allman" and "everythingness" resolved to a selector.
  if (/\b(?:selected|selection)\b/.test(lower)) {
    return resolvedFrom(findDoc(docs, "selector", "selected"), context, "fuzzy");
  }
  if (/\b(?:all|everything)\b/.test(lower)) {
    return resolvedFrom(findDoc(docs, "selector", "all"), context, "fuzzy");
  }

  // When nothing meaningful remains after stripping the verb + known prefixes, there
  // is no positive source; return empty so the caller defaults to `all`. Falling back
  // to the raw sourceText here used to re-introduce the verb word and wrongly fuzzy-match a kind.
  const query = withoutEffect || (hasEffector ? "selected" : "");
  if (!query) return { label: "", diagnostics: [], resolution: "explicit" };
  // `bestDoc` only returns a kind that is exact or inside the edit-ratio floor; exact names
  // were taken above, so a kind here is a confident typo. Entities come after kinds, and an
  // entity here is a fuzzy hit.
  const kind = bestDoc(docs, "nodeKind", query);
  if (kind) return resolvedFrom(kind, context, docResolution(kind, query));
  const entity = bestDoc(docs, "entity", query, context);
  return resolvedFrom(entity, context, entity ? docResolution(entity, query) : "fuzzy");
};

export const sourceQueryFromText = (sourceText: string): string => {
  const explicitKind = readOption(sourceText, "kind");
  if (explicitKind) return explicitKind;
  const explicitEntity = readOption(sourceText, "entity");
  if (explicitEntity) return explicitEntity;
  return stripKnownPrefixes(normalize(sourceText).replace(EFFECT_PREFIX_RE, ""));
};

/** Resolve a set-op operand substring to a Source, reusing the command index. */
export const resolveOperandSource = (
  operand: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): ResolvedSource => {
  const { base, clauses } = splitPredicate(operand);
  return withPredicate(resolveOperandSourceBase(base, docs, context), clauses);
};

const resolveOperandSourceBase = (
  operand: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): ResolvedSource => {
  const prefixed = resolvePrefixedAtom(operand, docs, context);
  if (prefixed) return prefixed;

  const trimmed = operand.trim();
  const pinned = pinnedEntityDoc(trimmed, context);
  if (pinned) return resolvedFrom(pinned, context, "explicit");

  const lower = normalize(operand);
  // A selector operand is grammar only when it IS the selector word (`not selected`).
  const selectorResolution: SourceResolution = findDoc(docs, "selector", lower) ? "explicit" : "fuzzy";
  if (/\b(selected|selection)\b/.test(lower)) {
    // Empty selection is valid: "not selected" over an empty set is a no-op, not an error.
    return { source: selectedSource(context), label: "selected", diagnostics: [], resolution: selectorResolution };
  }
  if (/\b(all|everything)\b/.test(lower)) {
    return { source: all(), label: "all", diagnostics: [], resolution: selectorResolution };
  }

  // Natural grammar: a bare operand resolves to a kind or entity too, so kind:/entity:
  // prefixes are optional inside set-ops. Exact matches win; a confident kind typo next;
  // a fuzzy entity hit is the last resort.
  const exactKind = findDoc(docs, "nodeKind", trimmed);
  if (exactKind) return resolvedFrom(exactKind, context, "exact");
  const exactEntity = exactEntityDocuments(context.entities, trimmed, 1)[0];
  if (exactEntity) return resolvedFrom(exactEntity, context, "exact");
  const fuzzyKind = bestDoc(docs, "nodeKind", trimmed);
  if (fuzzyKind) return resolvedFrom(fuzzyKind, context, "typo");
  const fuzzyEntity = bestDoc(docs, "entity", trimmed, context);
  if (fuzzyEntity) return resolvedFrom(fuzzyEntity, context, "fuzzy");

  return {
    label: operand,
    diagnostics: [
      { severity: "error", message: `Unresolved set operand "${operand}".` },
    ],
    resolution: "fuzzy",
  };
};
