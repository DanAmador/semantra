import { z } from "zod";

/**
 * The short written answer (Pro): the browser sends the question and the nodes and links its
 * graph is showing; the server has one model turn write two or three sentences that cite nodes
 * with `[n:<id>]` markers. Ids the browser did not send are dropped, so an answer never cites a
 * node that is not on screen.
 */

export const ANSWER_LIMITS = {
  nodes: 60,
  links: 200,
  question: 1000,
  text: 4000,
} as const;

export const AnswerNodeSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().max(300),
  kind: z.string().max(100),
});
export type AnswerNode = z.infer<typeof AnswerNodeSchema>;

export const AnswerLinkSchema = z.object({
  source: z.string().min(1).max(200),
  target: z.string().min(1).max(200),
  relation: z.string().max(100),
});
export type AnswerLink = z.infer<typeof AnswerLinkSchema>;

export const AnswerRequestSchema = z.object({
  question: z.string().trim().min(1).max(ANSWER_LIMITS.question),
  nodes: z.array(AnswerNodeSchema).min(1).max(ANSWER_LIMITS.nodes),
  links: z.array(AnswerLinkSchema).max(ANSWER_LIMITS.links).default([]),
});
export type AnswerRequest = z.infer<typeof AnswerRequestSchema>;

export const AnswerResponseSchema = z.object({
  /** The answer with `[n:<id>]` markers; every marker names a node the request carried. */
  text: z.string().max(ANSWER_LIMITS.text),
  /** Distinct ids cited in `text`, in order of first citation. */
  cited: z.array(z.string()),
});
export type AnswerResponse = z.infer<typeof AnswerResponseSchema>;
