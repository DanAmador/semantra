import { scopeFromConditions } from "./groupingGrammar";
import { parsePredicateClauses } from "./predicate";

import type { Source } from "@/entities/query/model/derivedQuery";

const EMPTY = "Write a condition, like kind = code.";

export type ConditionRead = { ok: true; source: Source } | { ok: false; message: string };

/**
 * A condition typed on its own (the Legend's "+ Group from a condition"), read the way a
 * Grouping's scope reads the text inside its `[...]`: `parsePredicateClauses`, then the same
 * lowering to a Source (`kind = code` is the set of code nodes). Brackets around it are allowed.
 * A clause that does not read gives the parser's own message.
 */
export const readCondition = (text: string): ConditionRead => {
  const inner = text.trim().replace(/^\[([^\]]*)\]$/, "$1").trim();
  if (!inner) return { ok: false, message: EMPTY };
  const parsed = parsePredicateClauses([inner]);
  const problem = parsed.diagnostics.find((diagnostic) => diagnostic.severity === "error");
  if (problem) return { ok: false, message: problem.message };
  if (parsed.effectors.length === 0) return { ok: false, message: EMPTY };
  return { ok: true, source: scopeFromConditions(parsed.effectors) };
};
