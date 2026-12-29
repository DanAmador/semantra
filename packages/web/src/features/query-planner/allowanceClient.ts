import { AskAllowanceSchema, type AskAllowance } from "@semantra/core/api";

import { askFetch } from "./askFetch";

/** The free questions asked this month, and whether this Account wants to hear about Pro. */
export const requestAllowance = async (signal?: AbortSignal): Promise<AskAllowance> =>
  AskAllowanceSchema.parse(await askFetch<unknown>("/query/allowance", { signal }));

/** "Tell me when Pro opens." */
export const askForPro = async (): Promise<AskAllowance> =>
  AskAllowanceSchema.parse(await askFetch<unknown>("/query/pro-interest", { method: "POST" }));
