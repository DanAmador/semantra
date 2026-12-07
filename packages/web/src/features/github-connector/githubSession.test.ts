import { beforeEach, describe, expect, it, vi } from "vitest";

import { GithubAuthError, GithubForbiddenError, GithubNotFoundError, GithubRateLimitError } from "./api/githubFetch";
import {
  githubAnonymousClient,
  githubClient,
  githubSignInClient,
  withGithubAccess,
  type GithubAccess,
} from "./githubSession";

const token = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("./auth/githubAuth", () => ({ getAccessToken: async () => token.value }));

const signIn = vi.hoisted(() => ({ value: null as string | null, forget: vi.fn() }));
vi.mock("@/shared/auth/githubSignInToken", () => ({
  githubSignInToken: () => signIn.value,
  forgetGithubSignInToken: signIn.forget,
}));

beforeEach(() => {
  token.value = null;
  signIn.value = null;
  signIn.forget.mockClear();
});

describe("withGithubAccess", () => {
  it("not connected: runs once, without a token, by merge date", async () => {
    const run = vi.fn(async (access: GithubAccess) => access);
    const access = await withGithubAccess(run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(access).toEqual({ gh: githubAnonymousClient(), exact: false, graphql: false, anonymous: true });
  });

  it("connected: runs with the token, exact", async () => {
    token.value = "ghu_x";
    const access = await withGithubAccess(async (given) => given);
    expect(access).toEqual({ gh: githubClient(), exact: true, graphql: true, anonymous: false });
  });

  it.each([new GithubNotFoundError(), new GithubForbiddenError("Resource not accessible by integration")])(
    "connected but refused here (%s): runs again without the token",
    async (refusal) => {
      token.value = "ghu_x";
      const seen: boolean[] = [];
      const result = await withGithubAccess(async (access) => {
        seen.push(access.anonymous);
        if (!access.anonymous) throw refusal;
        return "public";
      });
      expect(result).toBe("public");
      expect(seen).toEqual([false, true]);
    },
  );

  it("connected and rate-limited: does not try again without the token", async () => {
    token.value = "ghu_x";
    const run = vi.fn(async () => {
      throw new GithubRateLimitError(1);
    });
    await expect(withGithubAccess(run)).rejects.toBeInstanceOf(GithubRateLimitError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  describe("signed in with GitHub", () => {
    it("runs with the sign-in token first, exact", async () => {
      signIn.value = "gho_x";
      token.value = "ghu_x";
      const access = await withGithubAccess(async (given) => given);
      expect(access).toEqual({ gh: githubSignInClient(), exact: true, graphql: true, anonymous: false });
    });

    it("refused with the sign-in token: tries the App, then without a token", async () => {
      signIn.value = "gho_x";
      token.value = "ghu_x";
      const seen: GithubAccess["gh"][] = [];
      const result = await withGithubAccess(async (access) => {
        seen.push(access.gh);
        if (!access.anonymous) throw new GithubNotFoundError();
        return "public";
      });
      expect(result).toBe("public");
      expect(seen).toEqual([githubSignInClient(), githubClient(), githubAnonymousClient()]);
    });

    it("a revoked sign-in token is forgotten and moved past", async () => {
      signIn.value = "gho_x";
      const seen: boolean[] = [];
      const result = await withGithubAccess(async (access) => {
        seen.push(access.anonymous);
        if (!access.anonymous) throw new GithubAuthError();
        return "public";
      });
      expect(result).toBe("public");
      expect(seen).toEqual([false, true]);
      expect(signIn.forget).toHaveBeenCalledTimes(1);
    });

    it("rate-limited with the sign-in token: does not try the others", async () => {
      signIn.value = "gho_x";
      token.value = "ghu_x";
      const run = vi.fn(async () => {
        throw new GithubRateLimitError(1);
      });
      await expect(withGithubAccess(run)).rejects.toBeInstanceOf(GithubRateLimitError);
      expect(run).toHaveBeenCalledTimes(1);
    });
  });
});
