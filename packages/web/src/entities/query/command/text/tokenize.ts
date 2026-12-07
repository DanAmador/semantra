/**
 * Lexer for the query command grammar: produces an ordered stream of typed tokens,
 * each carrying its `[start, end)` char range so the editor segmenter can map
 * recognized spans to pills. Context-free and permissive; resolving text to a concrete Source is the parser's job.
 */

import { EFFECT_SYNONYM_VERB_SOURCE } from "./structuralVerbs";

export type GrammarTokenType =
  | "action" // select | highlight | dim | hide
  | "ref" // @handle — reference to a named query (lowers to byQueryResult)
  | "prefixed" // kind: | entity: | has: | dir: | depth:
  | "operator" // not | and | or
  | "lparen"
  | "rparen"
  | "neighbor" // neighbor(s) | hop(s), optionally "direct "
  | "depth" // +N
  | "path" // the `path` verb
  | "edge" // -- | --> | <-- | -type- | -type-> | <-type-
  | "semicolon"
  | "text"; // bare word, quoted string, or anything unrecognized

export interface GrammarToken {
  type: GrammarTokenType;
  /** Raw matched substring (verbatim, including any prefix and quotes). */
  text: string;
  /** Inclusive start offset into the source string. */
  start: number;
  /** Exclusive end offset into the source string. */
  end: number;
  /** prefixed: the key before the colon, lowercased (e.g. "kind"). */
  key?: string;
  /** prefixed: value after the colon, unquoted. depth: numeric string. operator: lowercased. ref: handle after `@`. */
  value?: string;
}

// A synonym verb (`match`, see EFFECT_VERB_SYNONYMS) pills as the action it is, but only when
// grammar follows it: "Match Point" is a name, not an action pill.
const ACTION_RE = new RegExp(`(label|highlight|dim|hide|${EFFECT_SYNONYM_VERB_SOURCE})(?=\\b)`, "iy");
const GROUP_REF_RE = /@([A-Za-z0-9_-]+)\/(?:id:)?"([^"]*)"/y;
const HANDLE_RE = /@([A-Za-z0-9_-]+)/y;
const PREFIXED_RE = /(kind|entity|has|dir|depth):("[^"]*"|[^\s();]+)/iy;
const DEPTH_RE = /\+(\d+)/y;
const NEIGHBOR_RE = /(?:direct\s+)?(?:neighbors?|hops?)(?=\b)/iy;
const PATH_RE = /path(?=\b)/iy;
const OPERATOR_RE = /(not|and|or)(?=\b)/iy;
const EDGE_RE = /(<)?-([A-Za-z_][A-Za-z0-9_]*)?-(>)?/y;
const TEXT_RE = /("[^"]*"|[^\s();]+)/y;

const unquote = (raw: string): string =>
  raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2
    ? raw.slice(1, -1)
    : raw;

/** Try a sticky regex at `pos`; return the match (with lastIndex reset) or null. */
const tryMatch = (re: RegExp, input: string, pos: number): RegExpExecArray | null => {
  re.lastIndex = pos;
  const match = re.exec(input);
  if (!match || match.index !== pos) return null;
  return match;
};

/**
 * Tokenize a full command string (may contain `;` separators). Whitespace is
 * skipped between tokens but preserved implicitly through the char ranges.
 */
export const tokenize = (input: string): GrammarToken[] => {
  const tokens: GrammarToken[] = [];
  let pos = 0;
  const len = input.length;

  while (pos < len) {
    const ch = input[pos];

    // Whitespace: skip.
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      pos += 1;
      continue;
    }

    // Single-char structural tokens.
    if (ch === "(") {
      tokens.push({ type: "lparen", text: "(", start: pos, end: pos + 1 });
      pos += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", text: ")", start: pos, end: pos + 1 });
      pos += 1;
      continue;
    }
    if (ch === ";") {
      tokens.push({ type: "semicolon", text: ";", start: pos, end: pos + 1 });
      pos += 1;
      continue;
    }

    // Group reference: @handle/"path" or @handle/id:"groupId"
    const groupRef = tryMatch(GROUP_REF_RE, input, pos);
    if (groupRef) {
      const end = pos + groupRef[0].length;
      tokens.push({
        type: "ref",
        text: groupRef[0],
        start: pos,
        end,
        value: groupRef[0],
      });
      pos = end;
      continue;
    }

    // Named-query reference: @handle; a bare @ with no handle falls through to TEXT_RE.
    const ref = tryMatch(HANDLE_RE, input, pos);
    if (ref) {
      const end = pos + ref[0].length;
      tokens.push({
        type: "ref",
        text: ref[0],
        start: pos,
        end,
        value: ref[1]!,
      });
      pos = end;
      continue;
    }

    // Prefixed atom: kind:/entity:/target:/priority:/dir:/depth:
    const prefixed = tryMatch(PREFIXED_RE, input, pos);
    if (prefixed) {
      const end = pos + prefixed[0].length;
      tokens.push({
        type: "prefixed",
        text: prefixed[0],
        start: pos,
        end,
        key: prefixed[1]!.toLowerCase(),
        value: unquote(prefixed[2]!),
      });
      pos = end;
      continue;
    }

    // Depth: +N (a neighbor depth marker).
    const depth = tryMatch(DEPTH_RE, input, pos);
    if (depth) {
      const end = pos + depth[0].length;
      tokens.push({
        type: "depth",
        text: depth[0],
        start: pos,
        end,
        value: depth[1]!,
      });
      pos = end;
      continue;
    }

    // Neighbor keyword cluster.
    const neighbor = tryMatch(NEIGHBOR_RE, input, pos);
    if (neighbor) {
      const end = pos + neighbor[0].length;
      tokens.push({ type: "neighbor", text: neighbor[0], start: pos, end });
      pos = end;
      continue;
    }

    // Path keyword.
    const path = tryMatch(PATH_RE, input, pos);
    if (path) {
      const end = pos + path[0].length;
      tokens.push({ type: "path", text: path[0], start: pos, end });
      pos = end;
      continue;
    }

    // Set-op operator.
    const operator = tryMatch(OPERATOR_RE, input, pos);
    if (operator) {
      const end = pos + operator[0].length;
      tokens.push({
        type: "operator",
        text: operator[0],
        start: pos,
        end,
        value: operator[1]!.toLowerCase(),
      });
      pos = end;
      continue;
    }

    // Canonical action word only; aliases stay text and are resolved by the parser's fuzzy index.
    const action = tryMatch(ACTION_RE, input, pos);
    if (action) {
      const end = pos + action[0].length;
      tokens.push({ type: "action", text: action[0], start: pos, end });
      pos = end;
      continue;
    }

    // Arrow edge pattern: -- | --> | <-- | -type- | -type-> | <-type-. Gated on a
    // leading -/< so it never probes ordinary tokens; direction goes in `key`, type
    // word in `value`. Ambiguity (both < and >) is detected later by the parser.
    if (ch === "-" || ch === "<") {
      const edge = tryMatch(EDGE_RE, input, pos);
      if (edge) {
        const left = Boolean(edge[1]); // "<"
        const right = Boolean(edge[3]); // ">"
        const direction =
          left && right ? "both" : right ? "out" : left ? "in" : "both";
        const end = pos + edge[0].length;
        tokens.push({
          type: "edge",
          text: edge[0],
          start: pos,
          end,
          key: direction,
          value: edge[2] ?? "",
        });
        pos = end;
        continue;
      }
    }

    // Bare word or quoted string.
    const text = tryMatch(TEXT_RE, input, pos);
    if (text) {
      const end = pos + text[0].length;
      tokens.push({ type: "text", text: text[0], start: pos, end });
      pos = end;
      continue;
    }

    // Defensive: advance one char so we never loop forever.
    pos += 1;
  }

  return tokens;
};

const NEIGHBOR_DIRECTION_WORDS = new Set(["in", "out", "both"]);

/** A `+N` depth marker, whether a bare `depth` token or a `depth:N` prefixed atom. */
const depthFromToken = (token: GrammarToken | undefined): number | null => {
  if (!token) return null;
  if (token.type === "depth") {
    const n = Number(token.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (token.type === "prefixed" && token.key === "depth") {
    const n = Number(token.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
};

/** A direction word, whether a bare `in`/`out`/`both` text token or a `dir:` prefixed atom. */
const directionFromToken = (token: GrammarToken | undefined): string | null => {
  if (!token) return null;
  if (token.type === "prefixed" && token.key === "dir") {
    const dir = (token.value ?? "").toLowerCase();
    return NEIGHBOR_DIRECTION_WORDS.has(dir) ? dir : null;
  }
  if (token.type === "text") {
    const dir = token.text.toLowerCase();
    return NEIGHBOR_DIRECTION_WORDS.has(dir) ? dir : null;
  }
  return null;
};

/** Human-readable label for a resolved `neighbors(depth, direction)` effector. */
export const neighborLabel = (depth: number, direction: string): string => {
  const dir = direction === "both" ? "" : ` ${direction}`;
  return `+${depth} neighbor${depth === 1 ? "" : "s"}${dir}`;
};

export interface NeighborCluster {
  depth: number;
  direction: string;
  /** Start offset of the whole cluster (includes a leading `+N` if present). */
  start: number;
  /** End offset of the whole cluster (includes any consumed trailing params). */
  end: number;
  /** Index the caller should resume scanning from. */
  nextIndex: number;
}

/**
 * Fold a `+N neighbor [depth:|dir:|out]…` token cluster starting at the
 * `neighbor` token at index `i`. Shared by the grammar parser (which uses
 * `depth`/`direction`/`nextIndex`) and the composer segmenter (which also
 * needs `start`/`end` to size the pill span).
 *
 * A trailing depth marker that immediately precedes another `neighbor`
 * keyword (`+2 neighbor +1 neighbor`) belongs to that next neighbor, not this
 * one — the scan stops so its `+1` is not swallowed as this cluster's
 * trailing param.
 */
export const foldNeighborCluster = (
  tokens: GrammarToken[],
  i: number
): NeighborCluster => {
  const token = tokens[i]!;
  let depth = 1;
  let direction = "both";
  let start = token.start;
  let end = token.end;

  // Depth may immediately precede the neighbor keyword (`+2 neighbor`).
  const prev = tokens[i - 1];
  const prevDepth = depthFromToken(prev);
  if (prevDepth !== null) {
    depth = prevDepth;
    start = prev!.start;
  }

  // Trailing params: `+2 neighbor out`, `neighbor depth:2 dir:in`.
  let j = i + 1;
  while (j < tokens.length) {
    const next = tokens[j]!;
    const nextDepth = depthFromToken(next);
    const nextDir = directionFromToken(next);
    if (nextDepth !== null) {
      if (tokens[j + 1]?.type === "neighbor") break;
      depth = nextDepth;
      end = next.end;
      j += 1;
      continue;
    }
    if (nextDir !== null) {
      direction = nextDir;
      end = next.end;
      j += 1;
      continue;
    }
    break;
  }

  return { depth, direction, start, end, nextIndex: j };
};

/** Replace each `[start, end)` range in `text` with spaces (length-preserving). */
export const blankRanges = (
  text: string,
  ranges: Array<[number, number]>
): string => {
  if (ranges.length === 0) return text;
  const chars = text.split("");
  for (const [start, end] of ranges) {
    for (let i = start; i < end && i < chars.length; i++) chars[i] = " ";
  }
  return chars.join("");
};
