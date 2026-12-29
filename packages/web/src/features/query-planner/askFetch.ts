import { resolveAccessToken } from "@/shared/api/apiClient";
import { authedFetch } from "@/shared/api/authedFetch";

/**
 * A request to one of Ask's routes. They count questions per Account, so they are the ones that get
 * its access token; the server's other routes refuse one.
 */
export const askFetch = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const token = await resolveAccessToken();
  return authedFetch<T>(path, { ...init, ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) });
};
