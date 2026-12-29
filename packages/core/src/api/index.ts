import { z } from "zod";

export const ErrorDetailSchema = z.object({
  field: z.string().min(1).optional(),
  message: z.string().min(1),
});

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.array(ErrorDetailSchema).optional(),
  }),
});

export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export type { paths as OpenApiPaths } from "./generated/openapi.types";
export type {
  GraphInputPayload,
  GraphLink,
  GraphNode,
  GraphPayload,
  LinkInput,
  NodeInput,
} from "./graphSchemas";


export {
  GithubAppStatusResponseSchema,
  GithubAppTokenBodySchema,
  GithubAppRefreshBodySchema,
  GithubAppTokensSchema,
} from "./githubAppSchemas";


export type {
  GithubAppStatusResponse,
  GithubAppTokenBody,
  GithubAppRefreshBody,
  GithubAppTokens,
} from "./githubAppSchemas";

export * from "./queryPlanSchemas";
export * from "./askAllowanceSchemas";
export * from "./queryAnswerSchemas";
export * from "./trustgraphSchemas";
