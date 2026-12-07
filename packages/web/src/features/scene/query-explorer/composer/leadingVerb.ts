import { EFFECT_SYNONYM_VERB_SOURCE } from "@/entities/query/command/text/structuralVerbs";

/** Verbs that may already lead the text; in selector mode we only auto-prefix
 *  when none is present (so `ask …` / `load …` definitions still parse). */
const LEADING_VERB_RE = new RegExp(
  `^\\s*(?:(?:label|highlight|dim|hide|ask|answer|rag|find|search|semantic|load|import|open)\\b|${EFFECT_SYNONYM_VERB_SOURCE})`,
  "i"
);

/** Prefix a neutral `highlight` so a bare selector lowers to a runnable command
 *  (the action is dropped on selector-only lowering; `select` is retired). */
export const withSelectVerb = (text: string): string =>
  text.trim() === "" || LEADING_VERB_RE.test(text) ? text : `highlight ${text}`;
