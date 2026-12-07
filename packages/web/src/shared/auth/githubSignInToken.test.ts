// @vitest-environment jsdom
import type { Session } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";

import { followGithubSignInToken, forgetGithubSignInToken, githubSignInToken } from "./githubSignInToken";

const session = (userId: string, providerToken?: string): Session =>
  ({ user: { id: userId }, provider_token: providerToken, access_token: "jwt" }) as unknown as Session;

beforeEach(() => {
  localStorage.clear();
});

describe("the GitHub sign-in token", () => {
  it("is kept from the session right after a GitHub sign-in", () => {
    followGithubSignInToken(session("u1", "gho_abc123"));
    expect(githubSignInToken()).toBe("gho_abc123");
  });

  it("stays through a later session without one (a reload, a renewal)", () => {
    followGithubSignInToken(session("u1", "gho_abc123"));
    followGithubSignInToken(session("u1"));
    expect(githubSignInToken()).toBe("gho_abc123");
  });

  it("is never taken from a Google sign-in", () => {
    followGithubSignInToken(session("u1", "ya29.google"));
    expect(githubSignInToken()).toBeNull();
  });

  it("is forgotten on sign-out", () => {
    followGithubSignInToken(session("u1", "gho_abc123"));
    followGithubSignInToken(null);
    expect(githubSignInToken()).toBeNull();
  });

  it("is forgotten when another account signs in without one", () => {
    followGithubSignInToken(session("u1", "gho_abc123"));
    followGithubSignInToken(session("u2", "ya29.google"));
    expect(githubSignInToken()).toBeNull();
  });

  it("forget clears it", () => {
    followGithubSignInToken(session("u1", "gho_abc123"));
    forgetGithubSignInToken();
    expect(githubSignInToken()).toBeNull();
  });
});
