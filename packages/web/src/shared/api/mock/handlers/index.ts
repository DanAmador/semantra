import type {
  ErrorEnvelopeSchema,
  GithubAppStatusResponseSchema,
  TrustGraphStatusSchema,
} from "@semantra/core/api";
import { http, HttpResponse } from "msw";
import type { z } from "zod";

// Every mock body uses `satisfies z.infer<typeof …Schema>` (never a type
// annotation, which would upcast and hide mismatches) so schema drift is a
// tsc error, not a silent demo break.

export const handlers = [
  // The static build has no GitHub App (no server to hold its client secret): status says so and
  // the token exchange answers the same 503 the real server sends when it is not configured.
  http.get("*/api/v1/github/status", () => {
    const body = { configured: false } satisfies z.infer<typeof GithubAppStatusResponseSchema>;
    return HttpResponse.json(body);
  }),
  http.post("*/api/v1/github/oauth/:op", () => {
    const body = {
      error: { code: "GITHUB_APP_NOT_CONFIGURED", message: "GitHub is not set up in the static demo." },
    } satisfies z.infer<typeof ErrorEnvelopeSchema>;
    return HttpResponse.json(body, { status: 503 });
  }),
  // TrustGraph runs only on the owner's computer, never behind the static build: status says it
  // cannot be reached and everything else answers the 503 the real server sends without it.
  http.get("*/api/v1/trustgraph/status", () => {
    const body = { reachable: false, flow: "", flowReady: false } satisfies z.infer<typeof TrustGraphStatusSchema>;
    return HttpResponse.json(body);
  }),
  http.all("*/api/v1/trustgraph/*", () => {
    const body = {
      error: { code: "TRUSTGRAPH_NOT_CONFIGURED", message: "TrustGraph is not available in the static demo." },
    } satisfies z.infer<typeof ErrorEnvelopeSchema>;
    return HttpResponse.json(body, { status: 503 });
  }),
];
