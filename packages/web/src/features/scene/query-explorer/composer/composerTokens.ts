import Fuse, { type IFuseOptions } from "fuse.js";

import {
  buildCommandDocuments,
  type CommandSearchDocument,
  type QueryTextContext,
} from "@/entities/query/command/text";
import { SEARCH_SINK_VERB_WORDS } from "@/entities/query/command/text/structuralVerbs";

/**
 * Each committed chunk in the Query Composer is a token (pill); the running list
 * lowers to the exact text string `parseCommandText` understands, so the parser
 * stays the single source of truth for lowering and validation.
 */
export type ComposerTokenType =
  | "action"
  | "source"
  | "edge"
  | "effector"
  | "set-op"
  | "text"
  // Triple-grammar-only (opt-in, see composerSegments.ts): merged property
  // phrase and bare `?` open-slot marker. Never produced by the DSL composer.
  | "property"
  | "open";

export interface ComposerToken {
  id: string;
  type: ComposerTokenType;
  /** Canonical contribution to the command string (e.g. `kind:Person`). */
  text: string;
  /** Pill display label (e.g. `Person`). */
  label: string;
  detail?: string;
  docId?: string;
}

/**
 * Which grammatical slot a suggestion fills — drives the dropdown's section
 * headers and the "what fits here" reasoning. `fuzzy` is the catch-all for
 * matches that don't fit at the caret but are surfaced as a fallback.
 */
export type SuggestionSection =
  | "action"
  | "source"
  | "combine"
  | "expand"
  | "fuzzy";

export interface ChunkSuggestion {
  id: string;
  label: string;
  detail: string;
  hint?: string;
  token: Omit<ComposerToken, "id">;
  /** Slot this suggestion fills (assigned by `suggestNextChunks`). */
  section?: SuggestionSection;
}

/**
 * Display order + human label for each section header. `action` leads because it
 * only ever appears at the start of a classic (non-selector) query, where the
 * verb comes first; everywhere else sources lead. `fuzzy` is always last.
 */
export const SECTION_META: Record<SuggestionSection, { label: string; order: number }> = {
  action: { label: "Action", order: 0 },
  source: { label: "Sources", order: 1 },
  combine: { label: "Combine", order: 2 },
  expand: { label: "Expand", order: 3 },
  fuzzy: { label: "Other matches", order: 4 },
};

// Action tokens must lead the command string (the parser keys the effect off
// the first word), then source, modifiers, and finally any free text.
const SLOT_ORDER: Record<ComposerTokenType, number> = {
  action: 0,
  source: 1,
  // Edge patterns sit between sources; share the effector tier (stable sort).
  edge: 2,
  effector: 2,
  "set-op": 3,
  text: 4,
  // Triple-only categories never flow through the DSL composer's authoring path;
  // placed near their closest analog (property ~ source, open ~ text) for exhaustiveness.
  property: 1,
  open: 4,
};

// Only one of each of these may exist at a time; re-adding replaces in place.
const SINGLE_SLOTS = new Set<ComposerTokenType>([
  "action",
  "source",
]);

// Structural verbs offered as suggestions. A search verb is deliberately absent:
// the runtime retired find/search/rag (structuralVerbs.ts), so offering one
// would produce a suggestion the executor won't run.
const STRUCTURAL_VERBS: Array<{
  text: string;
  hint: string;
  aliases: string[];
}> = [
  { text: "attach", hint: "Register a project's data (no spawn)", aliases: ["attach", "connect", "plug"] },
  { text: "load", hint: "Materialize a project's graph", aliases: ["load", "import", "open", "project"] },
];

// Verbs after which the composer expects free text (no source pill), sourced
// from the parser's canonical table so this can't drift from the executor.
const STRUCTURAL_QUERY_VERBS = SEARCH_SINK_VERB_WORDS;

// Appearance actions (paint the resulting set). In selector-first mode these are
// suppressed entirely — the set is authored here, the action lives elsewhere.
const APPEARANCE_ACTIONS = new Set(["label", "highlight", "dim", "hide"]);

const isAppearanceAction = (token: Omit<ComposerToken, "id">): boolean =>
  token.type === "action" && APPEARANCE_ACTIONS.has(token.text);

// Set-algebra operators. They join sources/groups into a combined set, so they
// surface as suggestions only once there's something to combine (a source).
// Grouping itself is typed ( ) — these just make the operators discoverable.
const SET_OPS: Array<{ text: string; hint: string; aliases: string[] }> = [
  { text: "not", hint: "Exclude the next part", aliases: ["not", "exclude", "without", "minus", "except"] },
  { text: "and", hint: "Intersect: in both", aliases: ["and", "intersect", "both", "overlap"] },
  { text: "or", hint: "Union: in either", aliases: ["or", "union", "either", "combine"] },
];

const GROUP_DETAIL: Partial<Record<CommandSearchDocument["group"], string>> = {
  effect: "action",
  nodeKind: "kind",
  edgeType: "edge",
  entity: "entity",
  selector: "scope",
  dataSource: "project",
  namedQuery: "query",
  effector: "expand",
};

/** The composer token for an entity reference (`entity:"Label"`), shared by the
 *  index doc mapping and the direct `context.entities` fast-path. */
const entityToken = (
  label: string,
  docId: string,
): Omit<ComposerToken, "id"> => ({
  type: "source",
  text: `entity:"${label}"`,
  label,
  detail: "entity",
  docId,
});

const isStructuralAction = (text: string): boolean =>
  STRUCTURAL_VERBS.some((verb) => verb.text === text);

/** Live-preview scratch queries mint `autogen_*` handles; addressable if typed
 *  explicitly, but never offered as a suggestion (first-time users can't know what they are). */
export const isSuggestableHandle = (handle: string): boolean =>
  !handle.startsWith("autogen_");

export interface SlotState {
  hasAction: boolean;
  action?: ComposerToken;
  structuralKind: "load" | "query" | null;
  hasSource: boolean;
}

export const slotState = (tokens: ComposerToken[]): SlotState => {
  const action = tokens.find((token) => token.type === "action");
  const structuralKind =
    action?.text === "load" || action?.text === "attach"
      ? "load"
      : action && STRUCTURAL_QUERY_VERBS.has(action.text)
        ? "query"
        : null;
  return {
    hasAction: Boolean(action),
    action,
    structuralKind,
    hasSource: tokens.some((token) => token.type === "source"),
  };
};

export const addToken = (
  tokens: ComposerToken[],
  token: ComposerToken
): ComposerToken[] => {
  if (SINGLE_SLOTS.has(token.type)) {
    const index = tokens.findIndex((existing) => existing.type === token.type);
    if (index >= 0) {
      const next = [...tokens];
      next[index] = token;
      return next;
    }
  }
  return [...tokens, token];
};

export const commandStringFromTokens = (tokens: ComposerToken[]): string =>
  [...tokens]
    .sort((a, b) => SLOT_ORDER[a.type] - SLOT_ORDER[b.type])
    .map((token) => token.text)
    .join(" ")
    .trim();

const tokenFromDoc = (
  doc: CommandSearchDocument
): Omit<ComposerToken, "id"> | null => {
  const detail = GROUP_DETAIL[doc.group] ?? doc.group;
  switch (doc.group) {
    case "effect":
      return doc.action
        ? { type: "action", text: doc.action, label: doc.action, detail, docId: doc.id }
        : null;
    case "nodeKind":
      // Insert the bare kind name (prefix-free grammar); the segmenter pills it
      // by matching the known-kinds list, and the parser resolves it to byKind.
      return doc.nodeKind
        ? {
            type: "source",
            text: doc.nodeKind,
            label: doc.nodeKind,
            detail: doc.count ? `kind · ${doc.count}` : detail,
            docId: doc.id,
          }
        : null;
    case "edgeType":
      // `has:<edgeType>` keeps its marker (disambiguates from bare kinds) and
      // lowers to byEdge — nodes touching that relationship.
      return doc.edgeType
        ? {
            type: "source",
            text: doc.value,
            label: doc.label,
            detail,
            docId: doc.id,
          }
        : null;
    case "entity":
      return entityToken(doc.label, doc.id);
    case "selector":
      return { type: "source", text: doc.value, label: doc.label, detail, docId: doc.id };
    case "dataSource":
      return {
        type: "source",
        text: doc.sourceName || doc.label,
        label: doc.sourceName || doc.label,
        detail: doc.count ? `project · ${doc.count}` : detail,
        docId: doc.id,
      };
    case "namedQuery":
      // `value` is the `@handle` atom; it contributes verbatim to the command
      // string and lowers to `byQueryResult` through the shared parser.
      return {
        type: "source",
        text: doc.value,
        label: doc.value,
        detail,
        docId: doc.id,
      };
    case "effector":
      return {
        type: "effector",
        text: doc.value === "neighbors" ? "+1 neighbor" : "path between",
        label: doc.label,
        detail,
        docId: doc.id,
      };
    default:
      return null;
  }
};

interface Rankable {
  suggestion: ChunkSuggestion;
  terms: string[];
}

/** The slot a vocabulary doc group fills. */
const SECTION_FOR_GROUP: Partial<
  Record<CommandSearchDocument["group"], SuggestionSection>
> = {
  effect: "action",
  nodeKind: "source",
  edgeType: "source",
  entity: "source",
  selector: "source",
  dataSource: "source",
  namedQuery: "source",
  effector: "expand",
};

const rankableFromDoc = (doc: CommandSearchDocument): Rankable | null => {
  // autogen_* handles are live-preview scratch queries: resolvable if typed,
  // never offered as a suggestion.
  if (
    doc.group === "namedQuery" &&
    !isSuggestableHandle(doc.value.replace(/^@/, ""))
  ) {
    return null;
  }
  const token = tokenFromDoc(doc);
  if (!token) return null;
  return {
    suggestion: {
      id: doc.id,
      label: token.label,
      detail: token.detail ?? "",
      token,
      section: SECTION_FOR_GROUP[doc.group] ?? "source",
    },
    terms: [doc.label, doc.value, ...doc.aliases],
  };
};

// A structural verb (attach/load) *produces* or binds a set, so it fills the
// source slot — it's an alternative to picking an existing source.
const verbRankable = (verb: (typeof STRUCTURAL_VERBS)[number]): Rankable => ({
  suggestion: {
    id: `action:${verb.text}`,
    label: verb.text,
    detail: "fetch",
    hint: verb.hint,
    token: { type: "action", text: verb.text, label: verb.text, detail: "fetch" },
    section: "source",
  },
  terms: verb.aliases,
});

const setOpRankable = (op: (typeof SET_OPS)[number]): Rankable => ({
  suggestion: {
    id: `set-op:${op.text}`,
    label: op.text,
    detail: "set-op",
    hint: op.hint,
    token: { type: "set-op", text: op.text, label: op.text, detail: "set-op" },
    section: "combine",
  },
  terms: op.aliases,
});

const pushGroups = (
  target: Rankable[],
  docs: CommandSearchDocument[],
  groups: CommandSearchDocument["group"][]
): void => {
  for (const group of groups) {
    for (const doc of docs) {
      if (doc.group !== group) continue;
      const rankable = rankableFromDoc(doc);
      if (rankable) target.push(rankable);
    }
  }
};

// The full-vocabulary rankables + their Fuse index are rebuilt for every
// keystroke otherwise. `context` is stable while typing, so memoize by its
// identity (a new context — graph/selection change — rebuilds once).
interface SuggestIndex {
  docs: CommandSearchDocument[];
  fuse: Fuse<Rankable>;
  /** Every rankable, in canonical section order — the pool slot-filtering draws from. */
  all: Rankable[];
}
const RANKABLE_FUSE_OPTIONS: IFuseOptions<Rankable> = {
  keys: [
    { name: "suggestion.label", weight: 0.6 },
    { name: "terms", weight: 0.4 },
  ],
  threshold: 0.4,
  ignoreLocation: true,
  useExtendedSearch: true,
};

const suggestIndexCache = new WeakMap<QueryTextContext, SuggestIndex>();

const suggestIndex = (context: QueryTextContext): SuggestIndex => {
  const cached = suggestIndexCache.get(context);
  if (cached) return cached;
  const docs = buildCommandDocuments(context);
  const all: Rankable[] = [];
  pushGroups(all, docs, ["effect"]);
  for (const verb of STRUCTURAL_VERBS) all.push(verbRankable(verb));
  pushGroups(all, docs, [
    "nodeKind",
    "edgeType",
    "selector",
    "dataSource",
    "namedQuery",
    "effector",
  ]);
  
  // Map entities from context.entities directly to bypass global index overhead
  const entityRankables: Rankable[] = context.entities.map((entity) => {
    const label = entity.label || entity.id;
    return {
      suggestion: {
        id: `entity:${entity.id}`,
        label,
        detail: "entity",
        token: entityToken(label, `entity:${entity.id}`),
        section: "source",
      },
      terms: [label, entity.id, entity.type].filter(Boolean) as string[],
    };
  });
  all.push(...entityRankables);

  for (const op of SET_OPS) all.push(setOpRankable(op));
  const fuse = new Fuse(all, RANKABLE_FUSE_OPTIONS);
  const index = { docs, fuse, all };
  suggestIndexCache.set(context, index);
  return index;
};

const dedupeLimit = (rankables: Rankable[], limit: number): ChunkSuggestion[] => {
  const seen = new Set<string>();
  const out: ChunkSuggestion[] = [];
  for (const rankable of rankables) {
    if (seen.has(rankable.suggestion.id)) continue;
    seen.add(rankable.suggestion.id);
    out.push(rankable.suggestion);
    if (out.length >= limit) break;
  }
  return out;
};

const PAREN_OPEN = "(";
const PAREN_CLOSE = ")";

export interface NextSlots {
  /** Sections grammatically valid at the caret, in display order. */
  sections: SuggestionSection[];
  /** A short human label of what fits next (drives the composer's slot hint). */
  hint: string;
}

/** What can grammatically follow the tokens left of the caret ("only show what fits here"). */
export const nextSlots = (
  tokens: ComposerToken[],
  selectorOnly = false
): NextSlots => {
  const last = tokens[tokens.length - 1];
  const atStart = tokens.length === 0;
  const afterOpenParen = last?.type === "text" && last.text === PAREN_OPEN;
  const afterCloseParen = last?.type === "text" && last.text === PAREN_CLOSE;
  const afterOperator = last?.type === "set-op";
  const afterAction = last?.type === "action";
  const afterOperand =
    last?.type === "source" || last?.type === "effector" || afterCloseParen;

  const expectingSource =
    atStart || afterOpenParen || afterOperator || afterAction;

  const sections: SuggestionSection[] = [];
  if (expectingSource) {
    if (atStart && !selectorOnly) sections.push("action");
    sections.push("source");
  }
  if (afterOperand) sections.push("combine", "expand");

  const hint = expectingSource
    ? atStart && !selectorOnly
      ? "an action or a source"
      : "a source"
    : "an operator or expand";

  return { sections, hint };
};

/** Short label of what the caret expects next (for the composer's slot hint). */
export const slotHint = (tokens: ComposerToken[], selectorOnly = false): string =>
  nextSlots(tokens, selectorOnly).hint;

/**
 * Ranks the next chunk a user could add at the caret: valid slots (see
 * {@link nextSlots}) first, then a dimmed fuzzy fallback over the rest of the
 * vocabulary so nothing is unreachable.
 */
export interface SuggestOptions {
  /** Selector-first mode: never suggest appearance actions; the action is a separate control. */
  selectorOnly?: boolean;
}

export const suggestNextChunks = (
  draft: string,
  tokens: ComposerToken[],
  context: QueryTextContext,
  limit = 8,
  opts: SuggestOptions = {}
): ChunkSuggestion[] => {
  const { selectorOnly = false } = opts;
  const slots = slotState(tokens);
  if (slots.structuralKind === "query") return [];

  const { docs, fuse, all } = suggestIndex(context);
  const query = draft.trim();

  // After `load`, only projects make sense — in both empty and typed states.
  if (slots.structuralKind === "load") {
    const projects: Rankable[] = [];
    pushGroups(projects, docs, ["dataSource"]);
    return query
      ? dedupeLimit(rankByFuse(projects, query), limit)
      : dedupeLimit(projects, limit);
  }

  const atStart = tokens.length === 0;
  const isStructuralVerb = (r: Rankable): boolean =>
    r.suggestion.token.type === "action" &&
    isStructuralAction(r.suggestion.token.text);
  const allow = (r: Rankable): boolean =>
    !(selectorOnly && isAppearanceAction(r.suggestion.token));

  const valid = new Set(nextSlots(tokens, selectorOnly).sections);
  const validPool = all.filter((r) => {
    const section = r.suggestion.section;
    if (!allow(r) || !section || !valid.has(section)) return false;
    // Structural verbs (attach/load) produce a set, so they fill the
    // source slot — but only at the start of an expression, never mid-query.
    if (isStructuralVerb(r) && !atStart) return false;
    return true;
  });

  // Stable group-by-section so headers read top-down (Sources → Combine → …)
  // and no section is starved by the limit before the next one is reached.
  const orderOf = (r: Rankable): number =>
    SECTION_META[r.suggestion.section ?? "fuzzy"].order;
  const bySection = (items: Rankable[]): Rankable[] =>
    items
      .map((item, index) => ({ item, index }))
      .sort((a, b) => orderOf(a.item) - orderOf(b.item) || a.index - b.index)
      .map(({ item }) => item);

  // Resting state: only what fits at the caret, in section order.
  if (!query) return dedupeLimit(bySection(validPool), limit);

  // Typed: valid matches first, then a dimmed fuzzy fallback over the whole
  // vocabulary for parts that don't fit here but the user may still want.
  const ranked = rankByFuse(validPool, query);
  const rankedIds = new Set(ranked.map((r) => r.suggestion.id));
  const fallback = fuse
    .search(query)
    .map((result) => result.item)
    .filter((r) => allow(r) && !rankedIds.has(r.suggestion.id))
    .map<Rankable>((r) => ({
      ...r,
      suggestion: { ...r.suggestion, section: "fuzzy" },
    }));

  return dedupeLimit(bySection([...ranked, ...fallback]), limit);
};

const rankByFuse = (rankables: Rankable[], query: string): Rankable[] =>
  new Fuse(rankables, RANKABLE_FUSE_OPTIONS)
    .search(query)
    .map((result) => result.item);
