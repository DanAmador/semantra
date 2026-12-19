import { AnswerResponseSchema, type AnswerRequest, type AnswerResponse } from "@semantra/core/api";

import { authedFetch } from "@/shared/api/authedFetch";

/** An answer failure, already in plain words the card can show as it is. */
export class AnswerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AnswerError";
  }
}

/** The short written answer: `POST /query/answer`. */
export const requestAnswer = async (request: AnswerRequest, signal?: AbortSignal): Promise<AnswerResponse> => {
  let body: unknown;
  try {
    body = await authedFetch<unknown>("/query/answer", { method: "POST", body: JSON.stringify(request), signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof TypeError) throw new AnswerError("Could not reach the server.", { cause: error });
    const message = error instanceof Error && error.message.trim() ? error.message : "Could not write an answer right now.";
    throw new AnswerError(message, { cause: error });
  }
  const parsed = AnswerResponseSchema.safeParse(body);
  if (!parsed.success) throw new AnswerError("The server sent an answer this app cannot read.", { cause: parsed.error });
  return parsed.data;
};
