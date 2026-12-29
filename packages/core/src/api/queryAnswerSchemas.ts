import { z } from "zod";

import { ExchangeSchema, HISTORY_LIMITS } from "./queryPlanSchemas";

/**
 * The short written answer (Pro): the browser sends the question and the nodes and links its
 * graph is showing; the server has one model turn write a few sentences that cite nodes
 * with `[n:<id>]` markers. Ids the browser did not send are dropped, so an answer never cites a
 * node that is not on screen.
 */

export const ANSWER_LIMITS = {
  nodes: 60,
  links: 200,
  question: 1000,
  text: 4000,
  /** Note passages one question may carry, and the characters of each. */
  passages: 12,
  passage: 2600,
  ranked: 10,
  chains: 10,
  chainLinks: 40,
  followUps: 3,
} as const;

export const AnswerNodeSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().max(300),
  kind: z.string().max(100),
  /** Words from the note itself, when the browser could read it. */
  text: z.string().max(ANSWER_LIMITS.passage).optional(),
});
export type AnswerNode = z.infer<typeof AnswerNodeSchema>;

export const AnswerLinkSchema = z.object({
  source: z.string().min(1).max(200),
  target: z.string().min(1).max(200),
  relation: z.string().max(100),
});
export type AnswerLink = z.infer<typeof AnswerLinkSchema>;

export const AnswerRankingSchema = z.object({
  /** "how many results rest on it" */
  measure: z.string().max(400),
  rows: z
    .array(z.object({ id: z.string().min(1).max(200), value: z.number(), each: z.string().max(200) }))
    .min(1)
    .max(ANSWER_LIMITS.ranked),
  /** The chains that join them, each link as the graph has it, in walking order. */
  chains: z.array(z.array(AnswerLinkSchema).min(1).max(ANSWER_LIMITS.chainLinks)).max(ANSWER_LIMITS.chains).default([]),
  /** Ranked nodes no chain reaches. */
  apart: z.array(z.string().min(1).max(200)).max(ANSWER_LIMITS.ranked).default([]),
});
export type AnswerRanking = z.infer<typeof AnswerRankingSchema>;

export const AnswerRequestSchema = z.object({
  question: z.string().trim().min(1).max(ANSWER_LIMITS.question),
  nodes: z
    .array(AnswerNodeSchema)
    .min(1)
    .max(ANSWER_LIMITS.nodes)
    .refine((nodes) => nodes.filter((node) => node.text !== undefined).length <= ANSWER_LIMITS.passages, {
      error: "Too many note passages",
    }),
  links: z.array(AnswerLinkSchema).max(ANSWER_LIMITS.links).default([]),
  /** How many nodes the plan left on screen, when more than `nodes` carries. */
  matched: z.number().int().nonnegative().optional(),
  /** A ranking the browser worked out: its rows in order, each with its number, and what the number is. */
  ranked: AnswerRankingSchema.optional(),
  /** Without a ranking: the ways the graph joins what is asked about, best first, each link as the graph has it. */
  chains: z.array(z.array(AnswerLinkSchema).min(1).max(ANSWER_LIMITS.chainLinks)).max(ANSWER_LIMITS.chains).optional(),
  history: z.array(ExchangeSchema).max(HISTORY_LIMITS.exchanges).optional(),
});
export type AnswerRequest = z.infer<typeof AnswerRequestSchema>;

export const AnswerResponseSchema = z.object({
  /** The answer with `[n:<id>]` markers; every marker names a node the request carried. */
  text: z.string().max(ANSWER_LIMITS.text),
  /** Distinct ids cited in `text`, in order of first citation. */
  cited: z.array(z.string()),
  /** Questions worth asking next. */
  followUps: z.array(z.string()).max(ANSWER_LIMITS.followUps).default([]),
});
export type AnswerResponse = z.infer<typeof AnswerResponseSchema>;
