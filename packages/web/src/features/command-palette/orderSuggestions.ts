/** Merge policy for command-palette suggestions: reorders `parseCommandText`'s grammar candidates (`base`) against connector entity hits without changing which candidates are generated. */
import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import {
  isGroupingCommandShaped,
  isOrderCommandShaped,
  STRUCTURAL_VERB_WORDS,
  TRAVERSALISH_RE,
} from "@/entities/query/command/text/structuralVerbs";

/**
 * At least one candidate in `base` that may run without being picked: not disabled, with at
 * least one lowered command, and resolved from grammar or an exact name rather than a guess
 * (`actsUnpicked`, N1 round 3).
 */
const hasAuthoritativeRunnable = (base: CommandCandidate[]): boolean =>
  base.some((c) => !c.disabled && c.commands.length > 0 && actsUnpicked(c));

/**
 * True when the input reads as a command the grammar knows: a structural verb (load, attach,
 * connect, detach, disconnect, semantic) or traversal shape (highlight, hide, label, dim,
 * attract, not, `kind:`, `+1 neighbor`, `@handle`…). The retired `ask` verb is deliberately
 * excluded. Such input ranks the parser's command rows above connector entity hits, so Enter
 * runs what was typed instead of pinning an entity over the verb (lane D finding 1: `detach`
 * and every traversal verb used to rank entity hits first).
 *
 * N1: the lens-verb/structure branch (`TRAVERSALISH_RE`) additionally requires `base` to hold
 * a runnable row whose source the text named with authority (`resolution` is not `fuzzy`).
 * "Dim Sum", "Hide and Seek" and "Attract Mode" lead with a real verb, but their remainders
 * only guess at a scene entity or selector, so the entity rows lead instead. The structural
 * branch (`STRUCTURAL_VERB_WORDS`) is left ungated: it names a data-source pathway, not a
 * guessed node set.
 */
export const hasLeadingCommandVerb = (input: string, base: CommandCandidate[] = []): boolean => {
  const trimmed = input.trim();
  const lead = trimmed.split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  // `group … by` is a Grouping (#123), a verb as sure as `load`.
  const structural = STRUCTURAL_VERB_WORDS.has(lead) || isGroupingCommandShaped(trimmed) || isOrderCommandShaped(trimmed);
  const lensLeads = TRAVERSALISH_RE.test(trimmed) && hasAuthoritativeRunnable(base);
  return structural || lensLeads;
};

/**
 * Orders grammar/command candidates against connector entity hits for a raw `input` string:
 * verb-leading input ranks `base` first (see {@link hasLeadingCommandVerb}), otherwise entity
 * hits stay first. Fuzzy parser rows always sit below the entity rows (N1 round 3): they are
 * offered, but they never lead.
 */
export const orderSuggestions = (
  input: string,
  entitySuggestions: CommandCandidate[],
  base: CommandCandidate[]
): CommandCandidate[] => {
  if (!hasLeadingCommandVerb(input, base)) return [...entitySuggestions, ...base];
  const sure = base.filter(actsUnpicked);
  const guesses = base.filter((c) => !actsUnpicked(c));
  return [...sure, ...entitySuggestions, ...guesses];
};

/** A grammar-token row (bare atom like `kind:`, `[]`, `-->`, `+N neighbor`) lives in the `Traversal` group and sinks under an "Advanced" divider until the scene has a query. */
export const isAdvancedGrammarSuggestion = (c: CommandCandidate): boolean =>
  c.group === "Traversal";

/** Empty-scene context boost: verb rows (find, path) lead, grammar-token rows sink under "Advanced". Non-empty scenes pass through untouched; input-driven candidates never reach this path. */
export const boostEmptySceneSuggestions = (
  candidates: CommandCandidate[],
  sceneIsEmpty: boolean
): CommandCandidate[] => {
  if (!sceneIsEmpty) return candidates;
  const primary = candidates.filter((c) => !isAdvancedGrammarSuggestion(c));
  const advanced = candidates.filter((c) => isAdvancedGrammarSuggestion(c));
  return [...primary, ...advanced];
};
