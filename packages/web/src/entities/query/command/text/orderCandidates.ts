import type { CommandCandidate, QueryTextContext } from "./queryTextTypes";
import type { SourceResolution } from "./sourceResolution";
import { structuralCandidate } from "./structuralCandidate";

import { MAX_ORDER_STEPS } from "@/entities/query/model/orderSteps";

/**
 * The palette's `order by` rows: `order by <field>` and `order <kind> by <field>` make a Timeline
 * with a step per value of the field (up to `MAX_ORDER_STEPS`), with no planner. A field typed in full is one runnable
 * row; a partial word offers the fields that match, acting only once picked (the resolution rule,
 * `sourceResolution.ts`); a field or kind the Scene has nothing for is one disabled row saying so.
 */

const MAX_ROWS = 8;
const ORDER_RE = /^\s*order\s+(?:("[^"]*"|\S+)\s+)?by(?=\s|$)/i;

const quoteIfNeeded = (value: string): string => (/[\s,[\]"=<>!~]/.test(value) ? `"${value.replace(/"/g, "")}"` : value);
const unquote = (word: string): string => word.trim().replace(/^"|"$/g, "").trim();
const listWords = (words: readonly string[]): string =>
  words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

/** The text an `order by` row prints: the inverse of the parse. */
const printOrder = (field: string, kind?: string): string =>
  `order${kind ? ` ${quoteIfNeeded(kind)}` : ""} by ${quoteIfNeeded(field)}`;

const orderRow = (
  sourceText: string,
  field: string,
  kind: string | undefined,
  distinct: number | undefined,
  resolution: SourceResolution
): CommandCandidate => {
  const label = printOrder(field, kind);
  const values = distinct === undefined ? "" : ` (${distinct} ${distinct === 1 ? "value" : "values"})`;
  return {
    ...structuralCandidate({
      sourceText,
      id: `order:${label}`,
      variantId: "order",
      label,
      hint: `Makes a Timeline of up to ${MAX_ORDER_STEPS} steps by ${field}${values}, smallest first, and divides the Scene by them. Opens the Timeline Panel.`,
      commands: [{ family: "structural", kind: "orderBy", field, ...(kind ? { nodeKind: kind } : {}) }],
      chips: [
        { kind: "action", label: "order by" },
        { kind: "selector", label: field },
      ],
      confidence: resolution === "fuzzy" ? 0.6 : 0.97,
    }),
    resolution,
  };
};

const blockedRow = (sourceText: string, message: string): CommandCandidate =>
  structuralCandidate({
    sourceText,
    id: `order:blocked:${sourceText}`,
    variantId: "order-blocked",
    label: sourceText,
    hint: `Can't run yet. ${message}`,
    commands: [],
    chips: [{ kind: "action", label: "order by" }],
    diagnostics: [{ severity: "error", message }],
    disabled: true,
  });

export const orderCandidates = (rawText: string, context: QueryTextContext): CommandCandidate[] => {
  const sourceText = rawText.trim();
  const lead = ORDER_RE.exec(rawText);
  if (!lead) return [];
  const kindWord = lead[1] ? unquote(lead[1]) : undefined;
  const kind = kindWord
    ? context.knownKinds.find((known) => [kindWord, kindWord.replace(/s$/i, "")].some((word) => word.toLowerCase() === known.toLowerCase()))
    : undefined;
  if (kindWord && !kind) {
    const known = context.knownKinds.slice(0, 3);
    return [blockedRow(sourceText, `No kind called "${kindWord}" in the Scene.${known.length ? ` Try ${listWords(known)}.` : ""}`)];
  }

  const word = unquote(rawText.slice(lead[0].length));
  // No data at hand: the word is taken at face value and the run checks it.
  if (!context.orderFields) return word ? [orderRow(sourceText, word, kind, undefined, "exact")] : [];
  const fields = context.orderFields(kind);
  const scope = kind ? ` among the ${kind} nodes` : "";
  if (fields.length === 0) return [blockedRow(sourceText, `No node${kind ? ` of kind ${kind}` : ""} in the Scene has a value to order by.`)];

  const lower = word.toLowerCase();
  const exact = fields.find((entry) => entry.field.toLowerCase() === lower);
  if (word && exact) return [orderRow(sourceText, exact.field, kind, exact.distinct, "exact")];

  const matches = fields.filter((entry) => entry.field.toLowerCase().startsWith(lower));
  const inside = fields.filter((entry) => !matches.includes(entry) && entry.field.toLowerCase().includes(lower));
  const offered = word ? [...matches, ...inside] : fields;
  if (offered.length === 0) {
    return [blockedRow(sourceText, `No field called "${word}" has a value${scope}. Try ${listWords(fields.slice(0, 3).map((entry) => entry.field))}.`)];
  }
  return offered.slice(0, MAX_ROWS).map((entry) => orderRow(sourceText, entry.field, kind, entry.distinct, "fuzzy"));
};
