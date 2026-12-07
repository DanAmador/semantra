import type { OpenApiPaths } from "@semantra/core";
import createClient from "openapi-fetch";

import { serverFetch } from "@/shared/api/serverFetch";
import { resolveServerUrl } from "@/shared/lib/server";

const baseUrl = resolveServerUrl();

// `serverFetch` is the real `fetch` in the normal build; only in static-demo
// mode does it answer /api/v1 in-process instead (see F21 in
// shared/api/serverFetch.ts).
export const client = createClient<OpenApiPaths>({ baseUrl, fetch: serverFetch });

let authHeaderProvider: (() => HeadersInit) | null = null;

export const setAuthHeaderProvider = (
  provider: (() => HeadersInit) | null,
): void => {
  authHeaderProvider = provider;
};

export const resolveAuthHeaders = (): HeadersInit => authHeaderProvider?.() ?? {};

client.use({
  async onRequest({ request }) {
    const headers = authHeaderProvider?.();
    if (headers) {
      new Headers(headers).forEach((v, k) => request.headers.set(k, v));
    }
    return request;
  },
});
