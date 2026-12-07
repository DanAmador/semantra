import { z } from "zod";

/**
 * The GitHub Connector's wire contract (`/api/v1/github/*`). The browser talks to GitHub's REST
 * API itself; only the two calls that need the GitHub App's client secret come through here:
 * trading the code GitHub hands back for a user token, and refreshing that token. The server
 * keeps nothing: the tokens go back to the browser that asked.
 */

export const GithubAppStatusResponseSchema = z.object({
  /** Both the App's client id and secret are set on the server. */
  configured: z.boolean(),
  /** The App's client id, for the authorize URL; absent when not configured. */
  clientId: z.string().optional(),
  /** The App's URL name (`github.com/apps/<slug>`), for its install page; absent when unset. */
  slug: z.string().optional(),
});

export const GithubAppTokenBodySchema = z.object({
  /** The `code` GitHub put on the callback URL. */
  code: z.string().trim().min(1).max(200),
  /**
   * The PKCE verifier whose challenge went on the authorize URL. Absent when the code came from
   * installing the App, where GitHub authorizes on its own and sends no challenge.
   */
  codeVerifier: z.string().trim().min(43).max(128).optional(),
  /** The callback URL the code was sent to; GitHub checks it matches. */
  redirectUri: z.string().url().max(500),
});

export const GithubAppRefreshBodySchema = z.object({
  refreshToken: z.string().trim().min(1).max(500),
});

export const GithubAppTokensSchema = z.object({
  accessToken: z.string().min(1),
  /** Seconds the access token lasts; absent when the App's tokens do not expire. */
  expiresIn: z.number().int().positive().optional(),
  refreshToken: z.string().min(1).optional(),
  /** Seconds the refresh token lasts. */
  refreshTokenExpiresIn: z.number().int().positive().optional(),
});

export type GithubAppStatusResponse = z.infer<typeof GithubAppStatusResponseSchema>;
export type GithubAppTokenBody = z.infer<typeof GithubAppTokenBodySchema>;
export type GithubAppRefreshBody = z.infer<typeof GithubAppRefreshBodySchema>;
export type GithubAppTokens = z.infer<typeof GithubAppTokensSchema>;
