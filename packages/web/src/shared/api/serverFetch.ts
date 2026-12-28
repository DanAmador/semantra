import { sendRequest } from "@/shared/api/network";
import { mockApiEnabled } from "@/shared/config/staticMode";

/**
 * The fetch implementation for every request bound for the app server (the
 * openapi-fetch `client`, `authedFetch`/`authedFetchRaw`). Normally this is
 * exactly `fetch`. Only when {@link mockApiEnabled} — the deployed static
 * demo, or an explicit mock dev run — does it answer `/api/v1/*` from the
 * MSW handlers in-process instead of going over the network — see
 * `shared/api/mock/staticFetch.ts` (fixes F21: a service worker, which the
 * old approach depended on, is unavailable on an insecure origin like a LAN
 * http address).
 *
 * Deliberately gated on `mockApiEnabled`, not the broader `isStaticMode`: a
 * `dev:all` run with `VITE_STATIC=true` set locally still has a real backend
 * and must keep talking to it (see the comment on `mockApiEnabled`).
 *
 * The mock module is dynamically imported so it never ships in the real
 * build's entry chunk — mirrors the `startMocks` guard in `main.tsx`.
 */
export const serverFetch = async (request: Request): Promise<Response> => {
  if (!mockApiEnabled) return sendRequest(request);
  const { staticFetch } = await import("@/shared/api/mock/staticFetch");
  return staticFetch(request);
};
