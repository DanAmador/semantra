import type { GithubAppStatusResponse, GithubAppTokens } from "@semantra/core";
import { useSyncExternalStore } from "react";

import { client } from "@/shared/api/apiClient";
import { safeReturnPath } from "@/shared/auth/signInReturn";
import { absoluteAppUrl, ROUTES } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";
import { websiteStorage } from "@/shared/host/hostStorage";

/**
 * GitHub authorization for the GitHub connector (spec `2026-10-07-github-connector-design.md`):
 * the GitHub App's user authorization with state and PKCE, the code exchange and refresh through
 * our server (GitHub's token endpoint sends no CORS headers and wants the client secret), and the
 * browser's token store.
 *
 * The tokens live in localStorage (`semantra.github.tokens`), so a reload or a new tab stays
 * connected. That is the same exposure as the Supabase session, which this app already keeps in
 * localStorage: any script running on this origin can read either. The App asks for read-only
 * permissions on the repositories the person picked, and the access token lasts 8 hours.
 */

export interface GithubTokens {
  accessToken: string;
  /** When the access token stops working, in ms since the epoch. Absent: it does not expire. */
  expiresAt?: number;
  refreshToken?: string;
  /** When the refresh token stops working, in ms since the epoch. */
  refreshExpiresAt?: number;
}

export const GITHUB_TOKENS_KEY = "semantra.github.tokens";
/** This tab's authorization attempt: its state, its PKCE verifier, and where to return. */
export const GITHUB_ATTEMPT_KEY = "semantra.github.authorize";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
/** An access token with less than this left is refreshed before it is used. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const NOT_CONFIGURED: GithubAppStatusResponse = { configured: false };
const NOT_STARTED_HERE = "This GitHub sign-in did not start here.";
const NO_SERVER = "The Semantra server did not answer.";

// ── The server's GitHub App ─────────────────────────────────────────────────

let statusRequest: Promise<GithubAppStatusResponse> | null = null;

/** Whether this server has a GitHub App, asked once per page load. Any failure reads as not set up. */
export const githubAppStatus = (): Promise<GithubAppStatusResponse> => {
  statusRequest ??= client.GET("/github/status").then(
    ({ data, error }) => (error || !data ? NOT_CONFIGURED : data),
    () => NOT_CONFIGURED,
  );
  return statusRequest;
};

/** Where a person adds the App to more repositories (or another account). */
export const githubInstallUrl = (slug: string): string =>
  `https://github.com/apps/${encodeURIComponent(slug)}/installations/select_target`;

/** The callback address GitHub sends the person back to. It must be one of the App's callback URLs. */
const redirectUri = (): string => absoluteAppUrl(ROUTES.connectGithub);

// ── PKCE ────────────────────────────────────────────────────────────────────

const base64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** 48 random bytes are 64 base64url characters, inside RFC 7636's 43 to 128. */
const randomToken = (bytes: number): string => base64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** The S256 code challenge of a verifier (RFC 7636 §4.2): base64url of its SHA-256. */
export const pkceChallenge = async (verifier: string): Promise<string> =>
  base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

// ── The authorization attempt ───────────────────────────────────────────────

interface Attempt {
  state: string;
  verifier: string;
  returnTo: string;
}

const readAttempt = (): Attempt | null => {
  try {
    const raw = sessionStorage.getItem(GITHUB_ATTEMPT_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Attempt>;
    if (typeof value.state !== "string" || typeof value.verifier !== "string") return null;
    return { state: value.state, verifier: value.verifier, returnTo: String(value.returnTo ?? "") };
  } catch {
    return null;
  }
};

/** The attempt, forgotten as it is read: a callback is used once, whatever comes of it. */
const takeAttempt = (): Attempt | null => {
  const attempt = readAttempt();
  try {
    sessionStorage.removeItem(GITHUB_ATTEMPT_KEY);
  } catch {
    // Nothing kept, nothing to forget.
  }
  return attempt;
};

/**
 * Leaves for GitHub to authorize the App, with a fresh state and PKCE verifier kept in this tab.
 * GitHub returns to `/connect/github`, where {@link finishGithubAuthorize} takes over.
 */
export const startGithubAuthorize = async (returnTo: string): Promise<void> => {
  // Inside another app (Obsidian) the window is the host's: leaving it for GitHub has no way back (F3).
  if (isEmbedded()) throw new Error("Connecting GitHub works in Semantra in the browser.");
  const status = await githubAppStatus();
  if (!status.configured || !status.clientId) throw new Error("GitHub is not set up on this server.");
  const state = randomToken(16);
  const verifier = randomToken(48);
  const attempt: Attempt = { state, verifier, returnTo: safeReturnPath(returnTo) };
  try {
    sessionStorage.setItem(GITHUB_ATTEMPT_KEY, JSON.stringify(attempt));
  } catch {
    throw new Error("This browser would not keep the sign-in attempt. Try again outside a private window.");
  }
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", status.clientId);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  window.location.assign(url.toString());
};

/** What a failed server call says, as an Error a page can show. */
const serverError = (error: unknown, fallback: string): Error => {
  const message = (error as { error?: { message?: unknown } } | undefined)?.error?.message;
  return new Error(typeof message === "string" && message ? message : fallback);
};

/** GitHub's own `error` on the callback, in words. */
const githubCallbackError = (code: string, description: string | null): Error => {
  if (code === "access_denied") return new Error("GitHub access was not granted.");
  return new Error(description ? `GitHub said: ${description}` : `GitHub did not connect (${code}).`);
};

/**
 * The callback: checks the state against this tab's attempt, sends the code (and the attempt's
 * verifier) to our server, and keeps the tokens. An install returns without a state (GitHub sends
 * none unless the install link carried one): its code is exchanged without a verifier. The attempt
 * is forgotten either way.
 */
export const finishGithubAuthorize = async (search: URLSearchParams): Promise<{ returnTo: string }> => {
  const attempt = takeAttempt();
  const githubError = search.get("error");
  if (githubError) throw githubCallbackError(githubError, search.get("error_description"));

  const state = search.get("state");
  const isInstall = search.has("installation_id") || search.has("setup_action");
  let codeVerifier: string | undefined;
  if (state !== null) {
    if (!attempt || attempt.state !== state) throw new Error(NOT_STARTED_HERE);
    codeVerifier = attempt.verifier;
  } else if (!isInstall) {
    throw new Error(NOT_STARTED_HERE);
  }
  const returnTo = safeReturnPath(attempt?.returnTo);

  const code = search.get("code");
  if (!code) {
    // An install changed without asking for authorization again (repositories added): the tokens
    // already kept still work.
    if (isInstall && readTokens()) return { returnTo };
    throw new Error("GitHub did not send a code back.");
  }

  const { data, error } = await client
    .POST("/github/oauth/token", { body: { code, redirectUri: redirectUri(), ...(codeVerifier ? { codeVerifier } : {}) } })
    .catch(() => {
      throw new Error(NO_SERVER);
    });
  if (error || !data) throw serverError(error, "GitHub could not be connected.");
  writeTokens(toStoredTokens(data));
  return { returnTo };
};

// ── The token store ─────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const readTokens = (): GithubTokens | null => {
  try {
    const raw = websiteStorage.getItem(GITHUB_TOKENS_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<GithubTokens>;
    if (typeof value.accessToken !== "string" || !value.accessToken) return null;
    return value as GithubTokens;
  } catch {
    return null;
  }
};

const writeTokens = (tokens: GithubTokens | null): void => {
  // Storage that refuses: the connection lasts as long as nothing else needs it.
  if (tokens) websiteStorage.setItem(GITHUB_TOKENS_KEY, JSON.stringify(tokens));
  else websiteStorage.removeItem(GITHUB_TOKENS_KEY);
  notify();
};

/** Our server's answer as absolute times; a refresh that sends no new refresh token keeps the old one. */
const toStoredTokens = (answer: GithubAppTokens, previous?: GithubTokens): GithubTokens => {
  const now = Date.now();
  const tokens: GithubTokens = { accessToken: answer.accessToken };
  if (answer.expiresIn !== undefined) tokens.expiresAt = now + answer.expiresIn * 1000;
  if (answer.refreshToken) {
    tokens.refreshToken = answer.refreshToken;
    if (answer.refreshTokenExpiresIn !== undefined) tokens.refreshExpiresAt = now + answer.refreshTokenExpiresIn * 1000;
  } else if (previous?.refreshToken) {
    tokens.refreshToken = previous.refreshToken;
    if (previous.refreshExpiresAt !== undefined) tokens.refreshExpiresAt = previous.refreshExpiresAt;
  }
  return tokens;
};

let refreshing: Promise<string | null> | null = null;

const isRefused = (error: unknown, status: number | undefined): boolean =>
  status === 401 || (error as { error?: { code?: unknown } } | undefined)?.error?.code === "GITHUB_REFRESH_REFUSED";

const refresh = async (tokens: GithubTokens): Promise<string | null> => {
  const now = Date.now();
  const stillValid = tokens.expiresAt !== undefined && tokens.expiresAt > now;
  if (!tokens.refreshToken || (tokens.refreshExpiresAt !== undefined && tokens.refreshExpiresAt <= now)) {
    if (stillValid) return tokens.accessToken;
    writeTokens(null);
    return null;
  }
  const { data, error, response } = await client
    .POST("/github/oauth/refresh", { body: { refreshToken: tokens.refreshToken } })
    .catch(() => {
      throw new Error(NO_SERVER);
    });
  if (error || !data) {
    if (!isRefused(error, response?.status)) throw serverError(error, "GitHub's connection could not be renewed.");
    // Another tab may have renewed it first: GitHub's refresh tokens work once.
    const current = readTokens();
    if (current && current.refreshToken !== tokens.refreshToken) return current.accessToken;
    writeTokens(null);
    return null;
  }
  const next = toStoredTokens(data, tokens);
  writeTokens(next);
  return next.accessToken;
};

/**
 * The access token to call GitHub with, renewed first when less than 5 minutes are left (one
 * renewal however many callers ask at once). Null when GitHub is not connected, or the renewal was
 * refused (the tokens are forgotten then). A server that cannot be reached throws: that is not a
 * disconnection.
 */
export const getAccessToken = async (): Promise<string | null> => {
  const tokens = readTokens();
  if (!tokens) return null;
  if (tokens.expiresAt === undefined || tokens.expiresAt - Date.now() > REFRESH_MARGIN_MS) return tokens.accessToken;
  refreshing ??= refresh(tokens).finally(() => {
    refreshing = null;
  });
  return refreshing;
};

/** Forgets the tokens. The App stays installed on GitHub; the person removes it there. */
export const disconnectGithub = (): void => writeTokens(null);

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  // Another tab connecting or disconnecting.
  const onStorage = (event: StorageEvent) => {
    if (event.key === GITHUB_TOKENS_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

const isConnected = (): boolean => readTokens() !== null;

/** Whether GitHub is connected in this browser, kept current across tabs. */
export const useGithubConnected = (): boolean => useSyncExternalStore(subscribe, isConnected, () => false);
