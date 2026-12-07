// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
}));
vi.mock("@/shared/api/apiClient", () => ({ client: server }));

import {
  disconnectGithub,
  finishGithubAuthorize,
  getAccessToken,
  GITHUB_ATTEMPT_KEY,
  GITHUB_TOKENS_KEY,
  githubInstallUrl,
  pkceChallenge,
  startGithubAuthorize,
  type GithubTokens,
} from "./githubAuth";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const MINUTE = 60_000;

const storeTokens = (tokens: GithubTokens) => localStorage.setItem(GITHUB_TOKENS_KEY, JSON.stringify(tokens));
const storedTokens = (): GithubTokens | null => {
  const raw = localStorage.getItem(GITHUB_TOKENS_KEY);
  return raw ? (JSON.parse(raw) as GithubTokens) : null;
};
const keepAttempt = (state: string, verifier = "the-verifier", returnTo = "/scene?x=1") =>
  sessionStorage.setItem(GITHUB_ATTEMPT_KEY, JSON.stringify({ state, verifier, returnTo }));

beforeEach(() => {
  server.GET.mockReset();
  server.POST.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PKCE", () => {
  it("the challenge is base64url SHA-256 of the verifier (RFC 7636 appendix B)", async () => {
    await expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).resolves.toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("starting keeps state and verifier in this tab and sends their challenge to GitHub", async () => {
    server.GET.mockResolvedValue({ data: { configured: true, clientId: "Iv1.abc", slug: "semantra" } });
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);

    await startGithubAuthorize("/scene");

    const attempt = JSON.parse(sessionStorage.getItem(GITHUB_ATTEMPT_KEY) ?? "{}") as Record<string, string>;
    expect(attempt.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(attempt.returnTo).toBe("/scene");
    const url = new URL(assign.mock.calls[0]![0] as string);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("Iv1.abc");
    expect(url.searchParams.get("state")).toBe(attempt.state);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(await pkceChallenge(attempt.verifier!));
    expect(url.searchParams.get("redirect_uri")).toMatch(/\/connect\/github$/);
  });

  // F3: inside Obsidian the window is Obsidian's; leaving it for GitHub has no way back.
  it("refuses to start inside another app, and never leaves the window", async () => {
    server.GET.mockResolvedValue({ data: { configured: true, clientId: "Iv1.abc", slug: "semantra" } });
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      await expect(startGithubAuthorize("/scene")).rejects.toThrow();
    } finally {
      undo();
    }
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(GITHUB_ATTEMPT_KEY)).toBeNull();
  });

  it("the install link names the App", () => {
    expect(githubInstallUrl("semantra")).toBe("https://github.com/apps/semantra/installations/select_target");
  });
});

describe("finishGithubAuthorize", () => {
  it("a matching state sends the stored verifier, keeps the tokens and forgets the attempt", async () => {
    keepAttempt("s1", "v1", "/scene?x=1");
    server.POST.mockResolvedValue({
      data: { accessToken: "ghu_a", expiresIn: 28800, refreshToken: "ghr_a", refreshTokenExpiresIn: 15897600 },
    });

    await expect(finishGithubAuthorize(new URLSearchParams("code=c1&state=s1"))).resolves.toEqual({
      returnTo: "/scene?x=1",
    });

    expect(server.POST).toHaveBeenCalledWith(
      "/github/oauth/token",
      expect.objectContaining({ body: expect.objectContaining({ code: "c1", codeVerifier: "v1" }) }),
    );
    expect(storedTokens()).toMatchObject({ accessToken: "ghu_a", refreshToken: "ghr_a" });
    expect(storedTokens()?.expiresAt).toBeGreaterThan(Date.now());
    expect(sessionStorage.getItem(GITHUB_ATTEMPT_KEY)).toBeNull();
  });

  it("a state that does not match rejects, sends nothing, and forgets the attempt", async () => {
    keepAttempt("s1");

    await expect(finishGithubAuthorize(new URLSearchParams("code=c1&state=other"))).rejects.toThrow(
      "This GitHub sign-in did not start here.",
    );
    expect(server.POST).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(GITHUB_ATTEMPT_KEY)).toBeNull();
  });

  it("an install callback (no state) exchanges the code without a verifier", async () => {
    server.POST.mockResolvedValue({ data: { accessToken: "ghu_b" } });

    await expect(
      finishGithubAuthorize(new URLSearchParams("code=c2&installation_id=7&setup_action=install")),
    ).resolves.toEqual({ returnTo: "/scene" });

    const [, options] = server.POST.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(options.body).not.toHaveProperty("codeVerifier");
    expect(options.body.code).toBe("c2");
    expect(storedTokens()).toEqual({ accessToken: "ghu_b" });
  });

  it("GitHub's own error is said in words", async () => {
    await expect(
      finishGithubAuthorize(new URLSearchParams("error=access_denied&error_description=denied&state=s")),
    ).rejects.toThrow("GitHub access was not granted.");
  });
});

describe("getAccessToken", () => {
  it("is null when GitHub is not connected", async () => {
    await expect(getAccessToken()).resolves.toBeNull();
  });

  it("does not refresh a token with more than 5 minutes left, or one that never expires", async () => {
    storeTokens({ accessToken: "a", expiresAt: Date.now() + 30 * MINUTE, refreshToken: "r" });
    await expect(getAccessToken()).resolves.toBe("a");
    storeTokens({ accessToken: "b" });
    await expect(getAccessToken()).resolves.toBe("b");
    expect(server.POST).not.toHaveBeenCalled();
  });

  it("refreshes a token close to expiry, once for concurrent callers", async () => {
    storeTokens({ accessToken: "old", expiresAt: Date.now() + 2 * MINUTE, refreshToken: "r1" });
    server.POST.mockResolvedValue({
      data: { accessToken: "new", expiresIn: 28800, refreshToken: "r2", refreshTokenExpiresIn: 15897600 },
    });

    const tokens = await Promise.all([getAccessToken(), getAccessToken(), getAccessToken()]);

    expect(tokens).toEqual(["new", "new", "new"]);
    expect(server.POST).toHaveBeenCalledTimes(1);
    expect(server.POST).toHaveBeenCalledWith("/github/oauth/refresh", { body: { refreshToken: "r1" } });
    expect(storedTokens()).toMatchObject({ accessToken: "new", refreshToken: "r2" });
  });

  it("a refused refresh forgets the tokens", async () => {
    storeTokens({ accessToken: "old", expiresAt: Date.now() + MINUTE, refreshToken: "r1" });
    server.POST.mockResolvedValue({
      error: { error: { code: "GITHUB_REFRESH_REFUSED", message: "refused" } },
      response: new Response(null, { status: 401 }),
    });

    await expect(getAccessToken()).resolves.toBeNull();
    expect(storedTokens()).toBeNull();
  });

  it("a server that cannot be reached throws and keeps the tokens", async () => {
    storeTokens({ accessToken: "old", expiresAt: Date.now() + MINUTE, refreshToken: "r1" });
    server.POST.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(getAccessToken()).rejects.toThrow("The Semantra server did not answer.");
    expect(storedTokens()).toMatchObject({ accessToken: "old" });
  });

  it("disconnecting forgets the tokens", async () => {
    storeTokens({ accessToken: "a" });
    disconnectGithub();
    await expect(getAccessToken()).resolves.toBeNull();
  });
});
