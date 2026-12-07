/**
 * Recursive-descent grammar over the {@link tokenize} stream: produces a traversal statement's
 * effector list (author order), chips, diagnostics, and set-op-stripped text, delegating
 * atom-to-Source resolution back to the caller via `resolveOperand`.
 */
import type { CommandChip, QueryTextDiagnostic } from "./queryTextTypes";
import {
  blankRanges,
  foldNeighborCluster,
  neighborLabel,
  tokenize,
  type GrammarToken,
} from "./tokenize";

import {
  andEffector,
  derive,
  neighbors,
  notEffector,
  orEffector,
  type Effector,
  type Source,
  type SourceDirection,
} from "@/entities/query/model/derivedQuery";


/** A resolved set-op / source operand (mirrors the parser's source resolver). */
export interface OperandResolution {
  source?: Source;
  label: string;
  diagnostics: QueryTextDiagnostic[];
}

/** Resolve an operand substring (e.g. `kind:Person`, `selected`) to a Source. */
export type ResolveOperand = (operandText: string) => OperandResolution;

export interface EffectorPipeline {
  /** Effectors folded in author/encounter order. */
  effectors: Effector[];
  /** Chips describing each effector, in the same order. */
  chips: CommandChip[];
  diagnostics: QueryTextDiagnostic[];
  /**
   * Original text with consumed set-op clauses blanked out, so the positive
   * source parse does not mistake an operand (e.g. `selected` in
   * `dim not selected`) for the source.
   */
  strippedText: string;
  /** Count of `neighbors` effectors (drives the source resolver's hasEffector). */
  neighborCount: number;
  /** Count of `not`/`and`/`or` effectors (drives the `all` source default). */
  setOpCount: number;
}

const OPERAND_WORDS = new Set(["selected", "selection", "all", "everything"]);

// Bare words that are *not* operands — neighbor directions and effector-param
// leftovers. Every other bare word is treated as a potential kind/entity atom so
// the `kind:`/`entity:` prefixes are optional (e.g. `not (Place or Person)`); the
// resolver still validates it and errors on a true miss.
const RESERVED_OPERAND_TEXT = new Set([
  "in",
  "out",
  "both",
  "between",
  "direct",
  "only",
  "node",
  "nodes",
  "edge",
  "edges",
  "depth",
]);

/** A token that can stand as a flat set-op operand (not a paren group). */
const isFlatOperand = (token: GrammarToken | undefined): boolean => {
  if (!token) return false;
  if (token.type === "ref") return true;
  if (token.type === "prefixed") {
    return token.key === "kind" || token.key === "entity" || token.key === "has";
  }
  if (token.type === "text") {
    const text = token.text.toLowerCase();
    return OPERAND_WORDS.has(text) || !RESERVED_OPERAND_TEXT.has(text);
  }
  return false;
};

/** Human-readable label for a resolved inner pipeline (used in grouped chips). */
const pipelineLabel = (sourceLabel: string, chips: CommandChip[]): string => {
  const effectorLabels = chips.map((chip) => chip.label).filter(Boolean);
  return [sourceLabel, ...effectorLabels].filter(Boolean).join(" ");
};

interface WalkResult {
  effectors: Effector[];
  chips: CommandChip[];
  diagnostics: QueryTextDiagnostic[];
  neighborCount: number;
  setOpCount: number;
}

/**
 * Find the index of the matching `rparen` for an `lparen` at `openIndex`.
 * Returns -1 when the group is unclosed.
 */
const matchParen = (tokens: GrammarToken[], openIndex: number): number => {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i]!.type === "lparen") depth += 1;
    else if (tokens[i]!.type === "rparen") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
};

/** First token index that begins the effector region (or tokens.length). */
const effectorBoundary = (tokens: GrammarToken[]): number => {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (
      token.type === "neighbor" ||
      token.type === "depth" ||
      token.type === "lparen"
    ) {
      return i;
    }
    if (token.type === "operator" && isFlatOperand(tokens[i + 1])) return i;
    if (token.type === "operator" && tokens[i + 1]?.type === "lparen") return i;
  }
  return tokens.length;
};

/** Resolve an inner parenthesized pipeline (`source + effectors`) into a single `derive(...)` Source plus a label and diagnostics. */
const resolveGroup = (
  tokens: GrammarToken[],
  fullText: string,
  resolveOperand: ResolveOperand
): { source?: Source; label: string; diagnostics: QueryTextDiagnostic[] } => {
  const diagnostics: QueryTextDiagnostic[] = [];
  if (tokens.length === 0) {
    return {
      label: "()",
      diagnostics: [{ severity: "error", message: "Empty group." }],
    };
  }

  const boundary = effectorBoundary(tokens);
  const sourceTokens = tokens.slice(0, boundary);
  const sourceText =
    sourceTokens.length > 0
      ? fullText.slice(
          sourceTokens[0]!.start,
          sourceTokens[sourceTokens.length - 1]!.end
        )
      : "";

  // Inner effectors share the original text + absolute token offsets; blanks
  // are discarded (only the top-level statement needs stripped text).
  const inner = walk(tokens, fullText, resolveOperand, []);
  diagnostics.push(...inner.diagnostics);

  const resolved = sourceText
    ? resolveOperand(sourceText)
    : { source: undefined, label: "", diagnostics: [] as QueryTextDiagnostic[] };
  diagnostics.push(...resolved.diagnostics);

  if (!resolved.source) {
    return {
      label: pipelineLabel(resolved.label || "?", inner.chips),
      diagnostics,
    };
  }

  return {
    // Folding zero effectors is a no-op, so a group with no trailing effectors
    // (`(kind:Person[year>2020])`) is just its inner source — wrapping it in an
    // empty `derive` would produce a redundant node that breaks round-tripping.
    source:
      inner.effectors.length === 0
        ? resolved.source
        : derive(resolved.source, inner.effectors),
    label: pipelineLabel(resolved.label, inner.chips),
    diagnostics,
  };
};

/**
 * Walk `tokens` left-to-right, folding neighbor and set-op effectors in encounter order.
 * `blanks` accumulates the char ranges of consumed set-op clauses for `strippedText`.
 */
const walk = (
  tokens: GrammarToken[],
  fullText: string,
  resolveOperand: ResolveOperand,
  blanks: Array<[number, number]>
): WalkResult => {
  const effectors: Effector[] = [];
  const chips: CommandChip[] = [];
  const diagnostics: QueryTextDiagnostic[] = [];
  let neighborCount = 0;
  let setOpCount = 0;

  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;

    if (token.type === "neighbor") {
      const cluster = foldNeighborCluster(tokens, i);
      const direction = cluster.direction as SourceDirection;

      effectors.push(neighbors(cluster.depth, direction));
      chips.push({
        kind: "effector",
        label: neighborLabel(cluster.depth, direction),
      });
      neighborCount += 1;
      i = cluster.nextIndex;
      continue;
    }

    if (token.type === "operator") {
      const op = token.value as "not" | "and" | "or";
      const next = tokens[i + 1];

      // Grouped operand: `not ( ... )` → derive(...) wrapped in the set-op.
      if (next?.type === "lparen") {
        const closeIndex = matchParen(tokens, i + 1);
        const hasClose = closeIndex !== -1;
        const innerStart = i + 2;
        const innerEnd = hasClose ? closeIndex : tokens.length;
        const innerTokens = tokens.slice(innerStart, innerEnd);
        const groupEnd = hasClose ? tokens[closeIndex]!.end : fullText.length;

        const group = resolveGroup(innerTokens, fullText, resolveOperand);
        diagnostics.push(...group.diagnostics);
        if (!hasClose) {
          diagnostics.push({ severity: "error", message: "Unclosed group." });
        }
        blanks.push([token.start, groupEnd]);

        if (group.source) {
          effectors.push(
            op === "not"
              ? notEffector(group.source)
              : op === "and"
                ? andEffector(group.source)
                : orEffector(group.source)
          );
          chips.push({ kind: "effector", label: `${op} (${group.label})` });
          setOpCount += 1;
        }
        i = hasClose ? closeIndex + 1 : tokens.length;
        continue;
      }

      // Flat operand: `not selected`, `and kind:Person`.
      if (isFlatOperand(next)) {
        const resolved = resolveOperand(next!.text);
        diagnostics.push(...resolved.diagnostics);
        blanks.push([token.start, next!.end]);
        if (resolved.source) {
          effectors.push(
            op === "not"
              ? notEffector(resolved.source)
              : op === "and"
                ? andEffector(resolved.source)
                : orEffector(resolved.source)
          );
          chips.push({ kind: "effector", label: `${op} ${resolved.label}` });
          setOpCount += 1;
        }
        i += 2;
        continue;
      }

      // Not a set-op (no recognized operand): demote — leave the word in the
      // text so the positive-source parse can fuzzy-match it.
      i += 1;
      continue;
    }

    // Source atoms, action words, depth markers consumed by a neighbor, parens
    // without an operator, etc. — ignored by the effector walk.
    i += 1;
  }

  return { effectors, chips, diagnostics, neighborCount, setOpCount };
};

/**
 * Resolve the inside of a bracketed group (`kind:Person +1 neighbor`, `entity:a or entity:b`) to
 * one Source, the way a set operation reads `not ( … )`. A path stop in brackets reads this way.
 */
export const resolveGroupText = (
  innerText: string,
  resolveOperand: ResolveOperand
): OperandResolution => resolveGroup(tokenize(innerText), innerText, resolveOperand);

/** Parse the effector pipeline of a single traversal statement; atom resolution is delegated to `resolveOperand`. */
export const parseEffectorPipeline = (
  statementText: string,
  resolveOperand: ResolveOperand
): EffectorPipeline => {
  const tokens = tokenize(statementText);
  const blanks: Array<[number, number]> = [];
  const result = walk(tokens, statementText, resolveOperand, blanks);
  return {
    effectors: result.effectors,
    chips: result.chips,
    diagnostics: result.diagnostics,
    strippedText: blankRanges(statementText, blanks),
    neighborCount: result.neighborCount,
    setOpCount: result.setOpCount,
  };
};
