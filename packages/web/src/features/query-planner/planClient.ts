import { PlanTurnSchema, type PlanRequest, type PlanTurn } from "@semantra/core/api";

import { authedFetch } from "@/shared/api/authedFetch";

/** A planner failure, already in plain words the card can show as they are. */
export class PlannerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PlannerError";
  }
}

/** One planner turn: `POST /query/plan`. */
export const requestPlanTurn = async (request: PlanRequest, signal?: AbortSignal): Promise<PlanTurn> => {
  let body: unknown;
  try {
    body = await authedFetch<unknown>("/query/plan", { method: "POST", body: JSON.stringify(request), signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof TypeError) throw new PlannerError("Could not reach the server.", { cause: error });
    const message = error instanceof Error && error.message.trim() ? error.message : "Could not make a plan right now.";
    throw new PlannerError(message, { cause: error });
  }
  const parsed = PlanTurnSchema.safeParse(body);
  if (!parsed.success) throw new PlannerError("The server sent a plan this app cannot read.", { cause: parsed.error });
  return parsed.data;
};
