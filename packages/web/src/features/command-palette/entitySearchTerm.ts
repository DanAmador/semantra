import {
  ATTACH_VERBS_RE,
  DETACH_VERBS_RE,
  isGroupingCommandShaped,
  isOrderCommandShaped,
  LOAD_VERBS_RE,
} from "@/entities/query/command/text/structuralVerbs";
import { connectorRegistry } from "@/entities/query/model/connector";

/**
 * The palette's one character floor, shared by everything that has to agree on it:
 * `useEntitySearch` (below this, no connector search fires), `assembleSuggestions` (below
 * this, no teaching-example fallback), and `PaletteSuggestionList`'s empty-state hint
 * (which prints this number). PG8: those three used to be three separate literal `3`s, and
 * the hint told users to type more based on a *derived* search term rather than on what
 * they had typed, so a sixteen-character input could be told to type three characters.
 */
export const MIN_SEARCH_CHARS = 3;

/** Legacy quick-start verbs retired from the grammar but still typed from muscle-memory; stripped from the entity-search term so `seed Ada Lovelace` searches for `Ada Lovelace`, not a zero-hit verb+label string. */
const LEGACY_SEARCH_VERBS_RE = /^(seed|find|ask)\b/i;

// AR5: single-word proxy for "is this a known source prefix", kept ONLY for the early-boot
// window before any connector has registered (registration is async, see `main.tsx`'s
// `await import("@/entities/query/lib/connectors")`). Once
// the registry has at least one connector, `stripSourcePrefix` below consults it directly
// instead of guessing, so this regex never fires past boot.
const FALLBACK_SOURCE_PREFIX_RE = /^[A-Za-z][\w-]*:\s*/;

/** Peels a leading `<connector label>: ` prefix off `trimmed`, matched case-insensitively
 * against the live connector registry (the retired quick-start `seed` row inserted that
 * prefix), so multi-word labels like `Open Library:` peel correctly and a real entity label
 * with a mid-phrase colon (`Star Wars: A New Hope`) is left alone unless some connector is
 * actually labeled `Star Wars`. Registry consulted at call time, never module scope, because
 * registration is async at app boot. Falls back to the old single-word regex only when the
 * registry is still empty (no real answer to consult yet); once populated, an unmatched
 * prefix is left as-is rather than guessed at. */
const stripSourcePrefix = (trimmed: string): string => {
  const connectors = connectorRegistry.all();
  if (connectors.length === 0) return trimmed.replace(FALLBACK_SOURCE_PREFIX_RE, "");
  const lower = trimmed.toLowerCase();
  for (const connector of connectors) {
    const prefix = `${connector.label.toLowerCase()}:`;
    if (lower.startsWith(prefix)) {
      return trimmed.slice(prefix.length).replace(/^\s+/, "");
    }
  }
  return trimmed;
};

/** Recovers the entity-search term from raw palette input by peeling a leading source prefix and a recognized action verb, so the connector's search receives the entity label alone. */
export const deriveEntitySearchTerm = (input: string): string => {
  // `group … by` sorts the scene; it names nothing to search for (#123).
  if (isGroupingCommandShaped(input) || isOrderCommandShaped(input)) return "";
  let term = stripSourcePrefix(input.trimStart());
  for (const verb of [
    LOAD_VERBS_RE,
    ATTACH_VERBS_RE,
    DETACH_VERBS_RE,
    LEGACY_SEARCH_VERBS_RE,
  ]) {
    if (verb.test(term)) {
      term = term.replace(verb, "");
      break;
    }
  }
  return term.trim();
};
