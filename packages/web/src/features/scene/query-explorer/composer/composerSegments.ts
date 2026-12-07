/** Segments a command string into `pill`s (recognized spans) and editable `gap`s, reusing the grammar lexer; always round-trips byte-for-byte, and the caret's current token stays a gap until a trailing space commits it. */
import type { ComposerToken, ComposerTokenType } from "./composerTokens";

import { STRUCTURAL_VERB_WORDS } from "@/entities/query/command/text/structuralVerbs";
import {
  foldNeighborCluster,
  neighborLabel,
  tokenize,
  type GrammarToken,
} from "@/entities/query/command/text/tokenize";


/** A recognized span rendered as a non-editable chip. */
export interface SegmentPillToken {
  /** Drives styling + slot semantics (reuses the composer token vocabulary). */
  category: ComposerTokenType;
  /** Exact source substring — round-trips into the command string verbatim. */
  source: string;
  /** Human-facing chip label (e.g. `Person` for `kind:Person`). */
  label: string;
  /** Entity id for a merged `Label (Id)` ref (e.g. `Q20811`). */
  refId?: string;
}

export type Segment =
  | { kind: "pill"; token: SegmentPillToken; range: [number, number] }
  | { kind: "gap"; text: string; range: [number, number] };

interface PillSpan {
  start: number;
  end: number;
  category: ComposerTokenType;
  label: string;
  refId?: string;
}

/** Maps a non-neighbor token to a pill span, or `null` to leave it as gap text. */
const spanForToken = (
  token: GrammarToken,
  index: number,
  knownKindsLower?: ReadonlySet<string>,
  entityLabels?: ReadonlyMap<string, string>
): Omit<PillSpan, "start" | "end"> | null => {
  switch (token.type) {
    case "action":
      return { category: "action", label: token.text };
    case "operator":
      return { category: "set-op", label: token.text };
    case "edge": {
      // Direction glyph + relationship type word, or `any` if untyped (e.g. `-->`). An undirected
      // pattern (`--`) matches either way round: a two-way arrow, not a dash (no em dashes in UI).
      const arrow = token.key === "out" ? "→" : token.key === "in" ? "←" : "↔";
      const type = token.value ? token.value : "any";
      return { category: "edge", label: `${arrow} ${type}` };
    }
    case "path":
      return { category: "effector", label: "path between" };
    case "lparen":
      return { category: "text", label: "(" };
    case "rparen":
      return { category: "text", label: ")" };
    case "prefixed": {
      if (token.key === "kind" || token.key === "entity") {
        return { category: "source", label: token.value ?? token.text };
      }
      // `has:<edgeType>` keeps its marker so it reads distinctly from a node kind.
      if (token.key === "has") {
        return { category: "source", label: token.text };
      }
      // dir:/depth: only make sense attached to a neighbor — leave as gap.
      return null;
    }
    case "text": {
      // Leading structural verb (shares STRUCTURAL_VERB_WORDS with the parser).
      if (index === 0 && STRUCTURAL_VERB_WORDS.has(token.text.toLowerCase())) {
        return { category: "action", label: token.text };
      }
      // A resolved connector id displays as its entity label; the id still round-trips.
      const resolvedLabel = entityLabels?.get(token.text);
      if (resolvedLabel) {
        return { category: "source", label: resolvedLabel };
      }
      // Prefix-free grammar: a bare word naming a known kind reads as a source pill.
      if (knownKindsLower?.has(token.text.toLowerCase())) {
        return { category: "source", label: token.text };
      }
      return null;
    }
    default:
      return null;
  }
};

/** Longest-first lowercased word lists per property phrase, so multi-word phrases win over shorter prefixes. */
const sortedPhraseWordLists = (propertyPhrases: readonly string[]): string[][] =>
  [...propertyPhrases]
    .sort((a, b) => b.length - a.length)
    .map((phrase) => phrase.toLowerCase().split(/\s+/).filter(Boolean));

/** Does the token run starting at `index` spell one of `phraseWordLists`? Returns tokens consumed, or `null`. */
const matchPropertyPhrase = (
  tokens: GrammarToken[],
  index: number,
  phraseWordLists: string[][]
): number | null => {
  for (const words of phraseWordLists) {
    if (words.length === 0 || index + words.length > tokens.length) continue;
    let matched = true;
    for (let k = 0; k < words.length; k += 1) {
      const t = tokens[index + k]!;
      if (t.type !== "text" || t.text.toLowerCase() !== words[k]) {
        matched = false;
        break;
      }
    }
    if (matched) return words.length;
  }
  return null;
};

/** Collect non-overlapping pill spans, merging neighbor clusters into one. */
const pillSpans = (
  text: string,
  tokens: GrammarToken[],
  knownKindsLower?: ReadonlySet<string>,
  entityLabels?: ReadonlyMap<string, string>,
  propertyPhrases?: readonly string[]
): PillSpan[] => {
  const spans: PillSpan[] = [];
  const phraseWordLists =
    propertyPhrases && propertyPhrases.length > 0 ? sortedPhraseWordLists(propertyPhrases) : null;
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;

    // Opt-in triple grammar (only active when propertyPhrases is supplied): a text
    // run spelling a known property phrase merges into one `property` pill, and a
    // bare `?` becomes an `open` slot pill.
    if (phraseWordLists && token.type === "text") {
      const wordCount = matchPropertyPhrase(tokens, i, phraseWordLists);
      if (wordCount) {
        const endToken = tokens[i + wordCount - 1]!;
        spans.push({
          start: token.start,
          end: endToken.end,
          category: "property",
          label: text.slice(token.start, endToken.end),
        });
        i += wordCount;
        continue;
      }
      if (token.text === "?") {
        spans.push({ start: token.start, end: token.end, category: "open", label: "?" });
        i += 1;
        continue;
      }
    }

    // `Label (Id)` entity ref: lparen + known-id text + rparen, with the label
    // immediately before it (either the whole preceding token or the suffix of
    // a `prop:Label` filter token).
    if (token.type === "lparen" && entityLabels) {
      const idTok = tokens[i + 1];
      const close = tokens[i + 2];
      const label = idTok?.type === "text" ? entityLabels.get(idTok.text) : undefined;
      if (label && close?.type === "rparen") {
        const lower = label.toLowerCase();
        let start = token.start;
        // Guard: don't let this backward label scan cross into a token already
        // consumed by a property/open pill just pushed above, or a phrase like
        // "place of birth (Q106)" could get swallowed into the ref span.
        const guardEnd =
          spans.length > 0 &&
          (spans[spans.length - 1]!.category === "property" ||
            spans[spans.length - 1]!.category === "open")
            ? spans[spans.length - 1]!.end
            : null;
        for (let j = i - 1; j >= 0; j -= 1) {
          const t = tokens[j]!;
          if (guardEnd !== null && t.start < guardEnd) break;
          if (t.type !== "text" && t.type !== "lparen" && t.type !== "rparen") break;
          const run = text.slice(t.start, token.start); // includes any trailing space
          const trimmed = run.replace(/\s+$/, "");
          if (trimmed.toLowerCase().endsWith(lower)) {
            const labelStart = trimmed.length - label.length;
            // Clean boundary: run-start, a space, or the `prop:` colon.
            const before = labelStart === 0 ? "" : trimmed[labelStart - 1];
            if (labelStart === 0 || before === ":" || before === " ") {
              start = t.start + labelStart;
              break;
            }
          }
        }
        // Drop any spans already emitted for absorbed tokens (e.g. a label word
        // that doubles as a known kind and pilled on its own).
        while (spans.length > 0 && spans[spans.length - 1]!.start >= start) spans.pop();
        spans.push({ start, end: close.end, category: "source", label, refId: idTok.text });
        i += 3;
        continue;
      }
    }

    if (token.type === "neighbor") {
      const cluster = foldNeighborCluster(tokens, i);
      spans.push({
        start: cluster.start,
        end: cluster.end,
        category: "effector",
        label: neighborLabel(cluster.depth, cluster.direction),
      });
      i = cluster.nextIndex;
      continue;
    }

    const span = spanForToken(token, i, knownKindsLower, entityLabels);
    if (span) spans.push({ start: token.start, end: token.end, ...span });
    i += 1;
  }
  return spans;
};

/** Is the caret still typing inside `[start, end)` (not yet followed by a space)? */
const isActive = (
  text: string,
  caret: number | undefined,
  start: number,
  end: number
): boolean => {
  if (caret === undefined) return false;
  if (!(start < caret && caret <= end)) return false;
  return end === text.length || text[end] !== " ";
};

/**
 * Segments `text` into pills + gaps. When `caret` is given, the span it's editing
 * stays a gap (promote-on-space); omit it to pill every recognized span. Omitting
 * `propertyPhrases` disables the triple recognizer entirely (DSL composer callers).
 */
export const segment = (
  text: string,
  caret?: number,
  knownKinds?: ReadonlySet<string>,
  entityLabels?: ReadonlyMap<string, string>,
  propertyPhrases?: readonly string[]
): Segment[] => {
  const knownKindsLower = knownKinds
    ? new Set([...knownKinds].map((k) => k.toLowerCase()))
    : undefined;
  const spans = pillSpans(
    text,
    tokenize(text),
    knownKindsLower,
    entityLabels,
    propertyPhrases
  ).filter((span) => !isActive(text, caret, span.start, span.end));

  const segments: Segment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      segments.push({
        kind: "gap",
        text: text.slice(cursor, span.start),
        range: [cursor, span.start],
      });
    }
    segments.push({
      kind: "pill",
      token: {
        category: span.category,
        source: text.slice(span.start, span.end),
        label: span.label,
        ...(span.refId ? { refId: span.refId } : {}),
      },
      range: [span.start, span.end],
    });
    cursor = span.end;
  }

  if (cursor < text.length) {
    segments.push({ kind: "gap", text: text.slice(cursor), range: [cursor, text.length] });
  }

  // Guarantee a trailing editable gap so the caret always has a target after a
  // pill (and an empty editor renders one writable region).
  const last = segments[segments.length - 1];
  if (!last || last.kind === "pill") {
    segments.push({ kind: "gap", text: "", range: [text.length, text.length] });
  }

  return segments;
};

/** The bare word the caret sits in (autosuggest draft); stops at space/parens. */
export const wordAt = (text: string, caret: number): { start: number; value: string } => {
  let start = caret;
  while (start > 0) {
    const ch = text[start - 1]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "(" || ch === ")") break;
    start -= 1;
  }
  return { start, value: text.slice(start, caret) };
};

/**
 * Nested view of the flat segments where parenthesized ranges become group nodes,
 * driving the bracket containers that make set-op scope visible. Display-only;
 * `segment()`'s flat output stays the round-trip source of truth.
 */
export type RenderNode =
  | Segment
  | {
      kind: "group";
      /** Nesting depth (0 = outermost) — drives the container's tint. */
      depth: number;
      children: RenderNode[];
      range: [number, number];
    };

const isOpenParen = (seg: Segment): boolean =>
  seg.kind === "pill" && seg.token.category === "text" && seg.token.source === "(";

const isCloseParen = (seg: Segment): boolean =>
  seg.kind === "pill" && seg.token.category === "text" && seg.token.source === ")";

/**
 * Folds flat segments into a tree, nesting each balanced `(`…`)` run into a group
 * node. Unmatched `(` extends to the end; unmatched `)` renders flat. Pure.
 */
export const buildRenderTree = (segments: Segment[]): RenderNode[] => {
  const root: RenderNode[] = [];
  const stack: Array<{
    nodes: RenderNode[];
    group: Extract<RenderNode, { kind: "group" }> | null;
  }> = [{ nodes: root, group: null }];

  for (const seg of segments) {
    const top = stack[stack.length - 1]!;
    if (isOpenParen(seg)) {
      const group: Extract<RenderNode, { kind: "group" }> = {
        kind: "group",
        depth: stack.length - 1,
        children: [seg],
        range: [seg.range[0], seg.range[1]],
      };
      top.nodes.push(group);
      stack.push({ nodes: group.children, group });
      continue;
    }
    top.nodes.push(seg);
    if (top.group) top.group.range[1] = seg.range[1];
    if (isCloseParen(seg) && top.group && stack.length > 1) stack.pop();
  }

  return root;
};

/** Committed pills left of the caret, as composer tokens for slot reasoning. */
export const pillTokensBefore = (
  segments: Segment[],
  caret: number
): ComposerToken[] => {
  const out: ComposerToken[] = [];
  for (const seg of segments) {
    if (seg.kind === "pill" && seg.range[1] <= caret) {
      out.push({
        id: `pill-${seg.range[0]}`,
        type: seg.token.category,
        text: seg.token.source,
        label: seg.token.label,
      });
    }
  }
  return out;
};
