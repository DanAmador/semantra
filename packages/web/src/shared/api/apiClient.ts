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

let accessTokenProvider: (() => Promise<string | null>) | null = null;

/** Who gives the signed-in Account's access token, or null when nobody can be signed in. */
export const setAccessTokenProvider = (provider: (() => Promise<string | null>) | null): void => {
  accessTokenProvider = provider;
};

/** The Account's access token, fresh; null when signed out. Only for routes that know an Account. */
export const resolveAccessToken = async (): Promise<string | null> => (await accessTokenProvider?.()) ?? null;

client.use({
  async onRequest({ request }) {
    const headers = authHeaderProvider?.();
    if (headers) {
      new Headers(headers).forEach((v, k) => request.headers.set(k, v));
    }
    return request;
  },
});
