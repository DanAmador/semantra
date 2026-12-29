import { z } from "zod";

/** The error code of a question asked past the month's free ones. */
export const ASK_LIMIT_REACHED = "ASK_LIMIT_REACHED";

/** What an Account may ask a month and has asked, and whether it asked to hear about Pro. */
export const AskAllowanceSchema = z.object({
  plan: z.enum(["free", "pro"]).default("free"),
  limit: z.number().int().nonnegative(),
  used: z.number().int().nonnegative(),
  wantsPro: z.boolean(),
});
export type AskAllowance = z.infer<typeof AskAllowanceSchema>;
