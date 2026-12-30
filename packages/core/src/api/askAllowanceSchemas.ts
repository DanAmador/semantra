import { z } from "zod";

/** The error code of a question asked once the month's allowance is used up. */
export const ASK_LIMIT_REACHED = "ASK_LIMIT_REACHED";

/**
 * How much of the month's allowance an Account has used, and whether it asked to hear about Pro.
 * A share, because what a question uses depends on how much is read and written to answer it.
 */
export const AskAllowanceSchema = z.object({
  plan: z.enum(["free", "pro"]).default("free"),
  /** 0: nothing used yet. 1: used up until next month. */
  share: z.number().min(0).max(1),
  wantsPro: z.boolean(),
});
export type AskAllowance = z.infer<typeof AskAllowanceSchema>;
