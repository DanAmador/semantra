import { resolveAuthHeaders } from "@/shared/api/apiClient";
import { ServerError } from "@/shared/api/serverError";
import { serverFetch } from "@/shared/api/serverFetch";
import { resolveServerUrl } from "@/shared/lib/server";

const errorFromResponse = async (res: Response): Promise<Error> => {
  const body: unknown = await res.json().catch(() => ({}));
  const { message, code } = (body as { error?: { message?: string; code?: string } }).error ?? {};
  return new ServerError(message ?? res.statusText, code);
};

/**
 * Escape hatch for endpoints the typed `client` (openapi-fetch) can't model
 * (multipart uploads, binary downloads). Prefer the typed `client` otherwise.
 */
export const authedFetch = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const request = new Request(`${resolveServerUrl()}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...resolveAuthHeaders(),
      ...init?.headers,
    },
  });
  const res = await serverFetch(request);
  if (!res.ok) throw await errorFromResponse(res);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
};

/** Same as {@link authedFetch} but returns the raw Response, for binary payloads. */
export const authedFetchRaw = async (
  path: string,
  init?: RequestInit,
): Promise<Response> => {
  const request = new Request(`${resolveServerUrl()}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...resolveAuthHeaders(),
      ...init?.headers,
    },
  });
  const res = await serverFetch(request);
  if (!res.ok) throw await errorFromResponse(res);
  return res;
};
