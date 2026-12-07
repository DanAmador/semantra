import type { QueryTextDiagnostic } from "./queryTextTypes";

import type { Effector, PredicateOp } from "@/entities/query/model/derivedQuery";
import { filter } from "@/entities/query/model/derivedQuery";

// Multi-char operators first so ">=" is not mis-read as ">".
const OPS: PredicateOp[] = [">=", "<=", "!=", ">", "<", "=", "~"];

/** Pull every `[ … ]` run out of `text`; return the rest + the inner clauses. */
export const splitPredicate = (
  text: string
): { base: string; clauses: string[] } => {
  const clauses: string[] = [];
  const base = text.replace(/\[([^\]]*)\]/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    if (trimmed) clauses.push(trimmed);
    return "";
  });
  return { base, clauses };
};

const unquote = (raw: string): string =>
  raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2
    ? raw.slice(1, -1)
    : raw;

export const parsePredicateClauses = (
  clauses: string[]
): { effectors: Effector[]; diagnostics: QueryTextDiagnostic[] } => {
  const effectors: Effector[] = [];
  const diagnostics: QueryTextDiagnostic[] = [];
  for (const clause of clauses.flatMap((c) => c.split(","))) {
    const text = clause.trim();
    if (!text) continue;
    const op = OPS.find((candidate) => text.includes(candidate));
    if (!op) {
      diagnostics.push({ severity: "error", message: `Invalid predicate "${text}".` });
      continue;
    }
    const at = text.indexOf(op);
    const attr = text.slice(0, at).trim();
    const value = unquote(text.slice(at + op.length).trim());
    if (!attr) {
      diagnostics.push({ severity: "error", message: `Predicate missing attribute in "${text}".` });
      continue;
    }
    effectors.push(filter(attr, op, value));
  }
  return { effectors, diagnostics };
};
