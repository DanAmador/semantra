/**
 * QA10: hard cap on the connector-expand depth authorable in one command. `+2`
 * is the deepest silent expand; `+3`+ is surfaced as a warning candidate (NOT a
 * silent clamp) so the user chooses to broaden explicitly. Enforced at PARSE
 * time — the connector's chunked-frontier fetch owns the transport.
 */
export const MAX_EXPAND_DEPTH = 2;

/**
 * D1: total-node cap for a single depth-N expand. Iterative deepening fans out
 * one hop at a time; this bounds the union of EMITTED node QIDs so a `+2` on a
 * high-degree hub can't emit an O(limit²) node set. Once the emitted union
 * reaches this cap the connector stops accumulating rows that would introduce a
 * new node and ends the hop loop (rows for already-emitted nodes still land, so
 * per-center links stay complete) — the built payload's node count is therefore
 * bounded by this cap, not merely the next hop's discarded frontier.
 */
export const MAX_EXPAND_NODES = 400;

/**
 * D1-followup: total-row/link cap for a single depth-N expand. The node cap
 * ({@link MAX_EXPAND_NODES}) bounds distinct QIDs, but rows for an
 * ALREADY-emitted neighbour keep landing every time a new center also links to
 * it (that's intentional — it keeps per-center links complete, e.g. two
 * hop-1 nodes sharing a hop-2 neighbour). Left unbounded, a `+2` off a
 * full-fanout seed can multiply this into up to `frontier × limit` rows
 * (≈80 × 80 = 6400 at the defaults) even though the node union is capped at
 * ~400 — an O(limit²) edge weight the scene graph has to render and lay out.
 * 1600 (4× {@link MAX_EXPAND_NODES}) allows a healthy multi-edge density —
 * up to ~4 links per emitted node on average, comfortably above what a real
 * `+1`/`+2` of modest fan-out produces — while still cutting the ~6400
 * pathological case by 4×. Ordinary expands (dozens to a few hundred links)
 * never get close to it.
 */
export const MAX_EXPAND_EDGES = 1600;

/**
 * D1: clamp an authored depth to the runnable range. `+0` (seed only) never
 * reaches the expand branch, but we guard defensively; `+3`+ is authorable (a
 * warning candidate, not a silent clamp at parse time) yet executes capped at
 * {@link MAX_EXPAND_DEPTH}, matching the palette's "depth capped at 2" promise.
 */
export const clampExpandDepth = (depth: number): number => {
  if (!Number.isFinite(depth)) return 1;
  return Math.max(1, Math.min(MAX_EXPAND_DEPTH, Math.floor(depth)));
};

/**
 * Parse the `<entity> +N` surface form (the text-authorable expand). Returns the
 * left term (a QID or a name the caller resolves) and the requested depth, plus
 * `capped: true` when the depth exceeds {@link MAX_EXPAND_DEPTH}. `+0` (seed only)
 * is valid and returns `depth: 0`.
 *
 * Deliberately narrow: the `+N` must be the whole trailing token so this never
 * shadows the `<source> +N neighbor` traversal grammar (which the effector
 * pipeline owns) — a bare `+N` with no `neighbor(s)`/`hop(s)` keyword.
 */
export const parseConnectorExpandText = (
  input: string
): { term: string; depth: number; capped: boolean } | null => {
  const text = input.trim();
  const match = text.match(/^(.+?)\s*\+(\d+)$/);
  if (!match) return null;
  const term = match[1]!.trim();
  if (!term) return null;
  const requested = Number(match[2]);
  if (!Number.isFinite(requested)) return null;
  return {
    term,
    depth: requested,
    capped: requested > MAX_EXPAND_DEPTH,
  };
};
