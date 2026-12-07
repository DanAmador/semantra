/**
 * Shared structural/search verb helpers, factored out of `parseCommandText` so
 * connectors that contribute their own structural candidates parse the query body
 * identically without importing the full parser module.
 */

/** @lintignore Test-consumed structural-verb table; keep exported for test authoring even though production code only reaches it through this module's own derived exports. */
export const VERB_TABLE = [
  { verbs: ["load"], pathway: "load" },
  { verbs: ["attach", "connect"], pathway: "attach" },
  { verbs: ["detach", "disconnect"], pathway: "detach" },
] as const;

/**
 * Every leading verb word the grammar treats as a structural action: the flattened
 * {@link VERB_TABLE} plus the `semantic` sink verb. The Query Composer's segmenter
 * consumes this directly so its notion of "structural verb" can't drift from the parser's.
 */
export const STRUCTURAL_VERB_WORDS: ReadonlySet<string> = new Set([
  ...VERB_TABLE.flatMap((entry) => entry.verbs),
  "semantic",
]);

/**
 * The sink verb the composer treats as expecting free text: just `semantic`. The
 * retired `ask`/`find`/`search`/`rag` pathways had no live backend and are gone.
 */
export const SEARCH_SINK_VERB_WORDS: ReadonlySet<string> = new Set(["semantic"]);

const verbPatternFor = (
  pathway: (typeof VERB_TABLE)[number]["pathway"]
): string =>
  VERB_TABLE.filter((entry) => entry.pathway === pathway)
    .flatMap((entry) => entry.verbs)
    .join("|");

const leadingVerbRegExp = (pathway: (typeof VERB_TABLE)[number]["pathway"]): RegExp =>
  new RegExp(`^(${verbPatternFor(pathway)})\\b`, "i");

/** Leading verbs that select the load/materialize pathway. */
export const LOAD_VERBS_RE = leadingVerbRegExp("load");

/** Leading verbs that select the attach/source-binding pathway. */
export const ATTACH_VERBS_RE = leadingVerbRegExp("attach");

/** Leading verbs that select the detach/source-unbinding pathway (inverse of attach). */
export const DETACH_VERBS_RE = leadingVerbRegExp("detach");

/** The sink verb: `semantic <text>` always authors a `SinkProducer`, never a source, so it can't fall through to a traversal. */
export const SEMANTIC_VERB_RE = /^\s*semantic\b\s*/i;

/**
 * Effect-verb synonyms: a word a user reaches for that means one of the grammar's own
 * actions. `match` is `highlight` (lane D finding 2), for users coming from query tools where
 * "match" names the found set. Every parser surface reads its synonym list from here.
 *
 * Unrelated to the REMOTE `match` operation (`RemoteOperation` kind "match", authored as
 * `find <type> where …`): that one fetches from a connector; this one only names a local
 * highlight. A synonym reads as the verb only when grammar follows it
 * ({@link EFFECT_SYNONYM_VERB_SOURCE}), so "Match Point" stays a name to search for.
 */
export const EFFECT_VERB_SYNONYMS: Readonly<Record<string, "label" | "highlight" | "dim" | "hide" | "attract">> = {
  match: "highlight",
  show: "highlight",
};

/**
 * What must follow a synonym for it to read as a verb: a predicate, an `<action>:` colon, an
 * `@handle`, a `kind:`/`entity:`/`has:` operand, or a selector word. "match [x = y]" and
 * "match all" are commands; "Match Point" and "match.ts" are names (review I1).
 */
const GRAMMAR_FOLLOW = String.raw`(?=\s*(?:\[|:|@|(?:kind|entity|has):|(?:all|everything|selected|selection)\b))`;

/** Regex source matching an effect-verb synonym used AS a verb (never as the start of a name). */
export const EFFECT_SYNONYM_VERB_SOURCE = `(?:${Object.keys(EFFECT_VERB_SYNONYMS).join("|")})${GRAMMAR_FOLLOW}`;

const LEADING_SYNONYM_VERB_RE = new RegExp(`^\\s*(${EFFECT_SYNONYM_VERB_SOURCE})`, "i");

/** `text` without a leading synonym verb (`match [x = y]` → ` [x = y]`); unchanged otherwise. */
export const stripLeadingEffectSynonym = (text: string): string =>
  text.replace(LEADING_SYNONYM_VERB_RE, "");

/** The action a leading synonym verb names (`match [x = y]` → highlight), else undefined. */
export const leadingEffectSynonym = (
  text: string
): (typeof EFFECT_VERB_SYNONYMS)[string] | undefined => {
  const match = LEADING_SYNONYM_VERB_RE.exec(text);
  return match ? EFFECT_VERB_SYNONYMS[match[1]!.toLowerCase()] : undefined;
};

/**
 * Explicit grammar structure anywhere in the text: a `[…]` predicate, an arrow (`-->`, `--`,
 * `<--`, `-type->`, spaced like the grammar prints them), a `kind:`/`entity:`/`has:`/`group:`
 * operand, `+N neighbor|hop`, or an `@handle`. A name never carries these by accident; a
 * hyphenated name ("Spider-Man") is not an arrow.
 */
const STRUCTURE_SOURCE = String.raw`\[|(?:^|\s)<?-[A-Za-z0-9_]*->?(?=\s|$)|\b(?:kind|entity|has|group):|\+\d+\s*(?:neighbor|neighbors|hop|hops)\b|(?:^|\s)@[A-Za-z0-9_-]+`;

/**
 * Traversal-shape test for the grammar pathway selection: a traversal verb LEADS the text
 * (label, highlight, dim, hide, attract, semantic, not, or a synonym used as a verb), or the
 * text carries explicit structure ({@link STRUCTURE_SOURCE}). The retired `select` verb still
 * leads (typed from habit, it lowers to the default `highlight`).
 *
 * Selector words (all, everything, selected, selection) no longer make text a command on their
 * own, anywhere in it: "The Theory of Everything" and "All Quiet on the Western Front" are
 * titles, and reading them as `highlight all` ranked a whole-scene highlight above the film and
 * lit up the whole scene while the name was being typed (review C1). Inside a command they
 * still resolve as selectors (`highlight all`, `dim not selected`). `and`/`or` no longer lead
 * either: they join two sets, so they can't start a command, only a name ("And Then There
 * Were None").
 */
export const TRAVERSALISH_RE = new RegExp(
  `^\\s*(?:(?:label|highlight|dim|hide|attract|semantic|not|select)\\b|${EFFECT_SYNONYM_VERB_SOURCE})|${STRUCTURE_SOURCE}`,
  "i"
);

/** Leads with the `group` verb (not `groups`, `grouping` or `group-x`). */
export const GROUPING_LEAD_RE = /^\s*group(?=\s|\[|$)/i;

/** Reads as a Grouping command: `group by …` or `group [scope] by …`. */
const GROUPING_COMMAND_RE = /^\s*group\s*(?:\[[^\]]*\]\s*)?by(?=\s|$)/i;

/** Whether the text leads with the `group` verb, so the Grouping grammar (`groupingGrammar.ts`) should read it. */
export const isGroupingText = (text: string): boolean => GROUPING_LEAD_RE.test(text);

/**
 * Whether the text is unmistakably a Grouping command (#123). Stricter than
 * {@link isGroupingText}: "Group of Seven" is a name to search for, `group by folder` is grammar.
 */
export const isGroupingCommandShaped = (text: string): boolean => GROUPING_COMMAND_RE.test(text);

/** Reads as an ordering: `order by <field>` or `order <kind> by <field>`. */
const ORDER_COMMAND_RE = /^\s*order\s+(?:(?:"[^"]*"|\S+)\s+)?by(?=\s|$)/i;

/** Whether the text is unmistakably an ordering command: "Order of the Phoenix" is a name, `order by created` is grammar. */
export const isOrderCommandShaped = (text: string): boolean => ORDER_COMMAND_RE.test(text);

/**
 * Whether `text` reads as grammar rather than as a bare name to search for: it leads with a
 * registered structural verb ({@link STRUCTURAL_VERB_WORDS}: load, attach, connect, detach,
 * disconnect, semantic) or passes {@link TRAVERSALISH_RE} (a leading traversal verb, or explicit
 * structure), or reads `group … by` ({@link isGroupingCommandShaped}). These lists are the
 * grammar's own, so a verb added to one is covered here without a second list to keep in
 * sync. The remote verbs (`find`, `path`) are the remote
 * grammar's own check and are not repeated here.
 */
export const isCommandShaped = (text: string): boolean => {
  const trimmed = text.trim();
  const lead = trimmed.split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  return (
    STRUCTURAL_VERB_WORDS.has(lead) ||
    TRAVERSALISH_RE.test(trimmed) ||
    isGroupingCommandShaped(trimmed) ||
    isOrderCommandShaped(trimmed)
  );
};
