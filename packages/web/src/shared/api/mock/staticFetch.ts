import { getResponse } from "msw";

import { handlers } from "./handlers";

import { sendRequest } from "@/shared/api/network";

const API_PATH_PREFIX = "/api/v1/";

/**
 * Answers `/api/v1/*` requests from the existing MSW handlers in-process,
 * no service worker involved — so it works on any origin (LAN http, https,
 * localhost), where a service worker may be unavailable (F21). Everything
 * else (Wikidata/Wikipedia/vector/Supabase traffic, or any other non-API
 * URL) passes straight through to the real network untouched — see
 * AGENTS.md "Demo vs production".
 *
 * Only used in static-demo mode; see `shared/api/serverFetch.ts` for the
 * mode switch.
 */
export const staticFetch = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(API_PATH_PREFIX)) {
    return sendRequest(request);
  }

  const response = await getResponse(handlers, request);
  if (response) return response;

  // Same "warn only for our own /api/v1 surface" intent the old
  // service-worker config had (T8/AEA-008): visible in demo QA without
  // being noisy, and never an error since most server routes are
  // intentionally unmocked in the static demo.
  console.debug(`[static-demo] unhandled ${request.method} ${url.pathname}; answering 503`);
  return new Response(
    JSON.stringify({ error: { message: "This endpoint isn't available in the static demo." } }),
    { status: 503, headers: { "Content-Type": "application/json" } },
  );
};
