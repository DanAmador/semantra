import { z } from "zod";

/**
 * The query planner's protocol (docs/superpowers/specs/2026-10-11-query-planner-design.md): the
 * browser sends a request in plain words with a digest of its Scene, and gets back either a Plan
 * or lookups to answer first. Nothing here names a model or a provider: the server owns that
 * conversation, the browser owns the graph and runs the plan.
 */

// ── Scene digest ────────────────────────────────────────────────────────────────────────────

export const DIGEST_LIMITS = {
  kinds: 80,
  edgeTypes: 80,
  fields: 40,
  topValues: 8,
  groupings: 4,
  groups: 50,
  queries: 60,
  timelines: 10,
  datasets: 20,
} as const;

const named = z.object({ name: z.string().min(1), count: z.number().int().nonnegative() });

export const DigestFieldSchema = z.object({
  name: z.string().min(1),
  kinds: z.array(z.string()).max(DIGEST_LIMITS.kinds),
  /** Nodes that carry a value. */
  count: z.number().int().nonnegative(),
  type: z.enum(["number", "string", "boolean", "date"]),
  /** Number and date fields: the smallest and largest value, as written. */
  min: z.string().optional(),
  max: z.string().optional(),
  distinct: z.number().int().nonnegative(),
  /** String fields: the commonest values. */
  top: z
    .array(z.object({ value: z.string(), count: z.number().int().nonnegative() }))
    .max(DIGEST_LIMITS.topValues)
    .optional(),
});
export type DigestField = z.infer<typeof DigestFieldSchema>;

export const DigestGroupingSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  groups: z
    .array(z.object({ id: z.string().min(1), name: z.string(), count: z.number().int().nonnegative() }))
    .max(DIGEST_LIMITS.groups),
});
export type DigestGrouping = z.infer<typeof DigestGroupingSchema>;

export const SceneDigestSchema = z.object({
  datasets: z.array(z.object({ id: z.string(), name: z.string() })).max(DIGEST_LIMITS.datasets),
  kinds: z.array(named).max(DIGEST_LIMITS.kinds),
  edgeTypes: z.array(named).max(DIGEST_LIMITS.edgeTypes),
  fields: z.array(DigestFieldSchema).max(DIGEST_LIMITS.fields),
  groupings: z.array(DigestGroupingSchema).max(DIGEST_LIMITS.groupings),
  queries: z
    .array(z.object({ handle: z.string(), label: z.string(), action: z.string(), enabled: z.boolean() }))
    .max(DIGEST_LIMITS.queries),
  timelines: z
    .array(z.object({ id: z.string(), title: z.string(), blocks: z.number().int().nonnegative() }))
    .max(DIGEST_LIMITS.timelines),
  selected: z.number().int().nonnegative(),
  /** Kinds of the attached Dataset not drawn yet: a `rank` step may name one and brings its nodes in. */
  undrawnKinds: z.array(z.string()).max(DIGEST_LIMITS.kinds).optional(),
});
export type SceneDigest = z.infer<typeof SceneDigestSchema>;

// ── Plan ────────────────────────────────────────────────────────────────────────────────────

export const SELECTOR_OPS = [
  "all",
  "selected",
  "kind",
  "entity",
  "group",
  "where",
  "neighbors",
  "not",
  "and",
  "or",
] as const;
export type SelectorOp = (typeof SELECTOR_OPS)[number];

export const COMPARISONS = ["=", "!=", ">", ">=", "<", "<=", "~"] as const;
export type Comparison = (typeof COMPARISONS)[number];

/**
 * Which nodes a step acts on. Flat on purpose (an `op` and the fields that op reads, children in
 * `of`) rather than a union of shapes: it is what a model fills most reliably, and the browser's
 * compiler reports a missing field as a diagnostic on the step.
 *
 * - `kind`: `kind`. `entity`: `label`, and `id` when a lookup found it. `group`: `grouping`, `group`.
 * - `where`: `field` `cmp` `value`. `neighbors`, `not`: one child in `of`. `and`, `or`: two or more.
 */
export interface Selector {
  op: SelectorOp;
  kind?: string;
  label?: string;
  id?: string;
  grouping?: string;
  group?: string;
  field?: string;
  cmp?: Comparison;
  value?: string;
  of?: Selector[];
}

export const SelectorSchema: z.ZodType<Selector> = z.lazy(() =>
  z.object({
    op: z.enum(SELECTOR_OPS),
    kind: z.string().optional(),
    label: z.string().optional(),
    id: z.string().optional(),
    grouping: z.string().optional(),
    group: z.string().optional(),
    field: z.string().optional(),
    cmp: z.enum(COMPARISONS).optional(),
    value: z.string().optional(),
    of: z.array(SelectorSchema).max(8).optional(),
  })
);

export const EFFECT_VERBS = ["highlight", "dim", "hide", "label", "attract"] as const;
export type EffectVerb = (typeof EFFECT_VERBS)[number];

export const GROUP_KEY_KINDS = ["field", "relation", "algorithm"] as const;

export const GroupKeySchema = z.object({
  by: z.enum(GROUP_KEY_KINDS),
  /** A field, a relation, or `louvain` / `components` / `k-core`. */
  name: z.string().min(1),
});
export type PlanGroupKey = z.infer<typeof GroupKeySchema>;

export const PLAN_STEP_KINDS = ["effect", "group", "timeline", "path", "rank", "read"] as const;

/** What a `rank` step orders by: what the data calls important, how many links, a number it carries, or how many of a kind it holds. */
export const RANK_MEASURES = ["important", "linked", "field", "count"] as const;

export const RANK_LIMITS = { default: 5, max: 10 } as const;

/**
 * One thing the plan does. `effect`: `verb` on `target`. `group`: arrange by `keys` (within
 * `scope`). `timeline`: one cumulative Block per value of `orderBy` (within `scope`, arranged by
 * `keys` when given), named `title`. `path`: the route between the entities `from` and `to`
 * (through `via` when given). `rank`: the `limit` top nodes (of `kind`) by `rankBy` (`field` and
 * `countKind` name what the measures of those names read), or what the entity `restsOn` rests on, nearest first; joined by the chains between them.
 * `relation` (with `way`) narrows `linked` to one kind of link. `read`: answer from what the notes say
 * `about` something, or, with `earlier`, from what the last answer was about.
 */
export const PlanStepSchema = z.object({
  step: z.enum(PLAN_STEP_KINDS),
  verb: z.enum(EFFECT_VERBS).optional(),
  target: SelectorSchema.optional(),
  keys: z.array(GroupKeySchema).max(3).optional(),
  scope: SelectorSchema.optional(),
  title: z.string().optional(),
  orderBy: z.string().optional(),
  /** `path`: the entities the route runs between, and an optional one it passes through. */
  from: SelectorSchema.optional(),
  to: SelectorSchema.optional(),
  via: SelectorSchema.optional(),
  /** `rank` */
  rankBy: z.enum(RANK_MEASURES).optional(),
  kind: z.string().optional(),
  countKind: z.string().optional(),
  field: z.string().optional(),
  limit: z.number().optional(),
  restsOn: SelectorSchema.optional(),
  relation: z.string().optional(),
  way: z.enum(["in", "out"]).optional(),
  /** `read` */
  about: z.string().max(300).optional(),
  earlier: z.boolean().optional(),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const MAX_PLAN_STEPS = 12;

/** How many questions the graph can answer a plan may offer when it cannot answer the one asked. */
export const MAX_PLAN_SUGGESTIONS = 3;

export const PlanSchema = z.object({
  label: z.string().min(1),
  explanation: z.string(),
  steps: z.array(PlanStepSchema).max(MAX_PLAN_STEPS),
  /** Things the request named that the Scene does not have. */
  unresolved: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  /**
   * When the request is none of a path, a neighbourhood, a filter or a group: no steps, and a few
   * short questions this Scene can answer, written from its own kinds, fields and link names.
   */
  suggestions: z.array(z.string().trim().min(1)).max(MAX_PLAN_SUGGESTIONS).default([]),
});
export type Plan = z.infer<typeof PlanSchema>;

// ── Lookups ─────────────────────────────────────────────────────────────────────────────────

export const LOOKUP_LIMITS = { nodes: 20, values: 50 } as const;

export const LookupRequestSchema = z.discriminatedUnion("tool", [
  z.object({
    id: z.string().min(1),
    tool: z.literal("find_nodes"),
    text: z.string().min(1),
    kind: z.string().optional(),
    limit: z.number().int().min(1).max(LOOKUP_LIMITS.nodes),
  }),
  z.object({
    id: z.string().min(1),
    tool: z.literal("sample_values"),
    field: z.string().min(1),
    kind: z.string().optional(),
    limit: z.number().int().min(1).max(LOOKUP_LIMITS.values),
  }),
]);
export type LookupRequest = z.infer<typeof LookupRequestSchema>;

export const LookupResultSchema = z.union([
  z.object({
    id: z.string().min(1),
    nodes: z
      .array(z.object({ id: z.string(), label: z.string(), kind: z.string().optional() }))
      .max(LOOKUP_LIMITS.nodes),
  }),
  z.object({
    id: z.string().min(1),
    values: z.array(z.object({ value: z.string(), count: z.number().int().nonnegative() })).max(LOOKUP_LIMITS.values),
  }),
]);
export type LookupResult = z.infer<typeof LookupResultSchema>;

/** Why one step of a plan could not become queries, in plain words; `step` is its index. */
export const StepDiagnosticSchema = z.object({
  step: z.number().int().nonnegative(),
  message: z.string().min(1),
});
export type StepDiagnostic = z.infer<typeof StepDiagnosticSchema>;

// ── Turns ───────────────────────────────────────────────────────────────────────────────────

export const MAX_PROMPT_CHARS = 2000;

export const MAX_NAME_CANDIDATES = 30;

/** A node whose name matches a word of the request, found by the browser before asking. */
export const NameCandidateSchema = z.object({ id: z.string().min(1), label: z.string(), kind: z.string().optional() });
export type NameCandidate = z.infer<typeof NameCandidateSchema>;

export const HISTORY_LIMITS = { exchanges: 4, question: 1000, answer: 1500, nodes: 20 } as const;

/** One earlier question of the conversation, its answer without markers, and the nodes it was about, in order. */
export const ExchangeSchema = z.object({
  question: z.string().max(HISTORY_LIMITS.question),
  answer: z.string().max(HISTORY_LIMITS.answer),
  nodes: z.array(NameCandidateSchema).max(HISTORY_LIMITS.nodes).default([]),
});
export type Exchange = z.infer<typeof ExchangeSchema>;

export const MAX_TEXT_MATCHES = 12;

/**
 * A first turn carries `prompt`; a later one carries the `continuation` the server handed back,
 * with the answers to its lookups or the diagnostics of the plan it gave. Every turn carries the
 * digest, since what the model may name is rebuilt from it each turn.
 */
export const PlanRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS).optional(),
    /** First turn: nodes whose names match words of the prompt, so most names need no lookup. */
    candidates: z.array(NameCandidateSchema).max(MAX_NAME_CANDIDATES).optional(),
    /** First turn: nodes whose own text shares the request's rarer words, closest first. */
    matches: z.array(NameCandidateSchema).max(MAX_TEXT_MATCHES).optional(),
    /** First turn: what was asked and answered before it, oldest first. */
    history: z.array(ExchangeSchema).max(HISTORY_LIMITS.exchanges).optional(),
    digest: SceneDigestSchema,
    continuation: z.string().min(1).optional(),
    lookups: z.array(LookupResultSchema).max(8).optional(),
    diagnostics: z.array(StepDiagnosticSchema).max(MAX_PLAN_STEPS).optional(),
  })
  .refine((request) => request.prompt !== undefined || request.continuation !== undefined, {
    error: "A first turn needs a prompt",
  });
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export const PlanTurnSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plan"), plan: PlanSchema, continuation: z.string().min(1) }),
  z.object({
    kind: z.literal("lookup"),
    continuation: z.string().min(1),
    requests: z.array(LookupRequestSchema).min(1).max(8),
    /** What the planner is doing, in a few plain words, for the card. */
    status: z.string(),
  }),
]);
export type PlanTurn = z.infer<typeof PlanTurnSchema>;
