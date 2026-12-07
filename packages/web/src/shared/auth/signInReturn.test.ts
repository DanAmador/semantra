// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  SIGN_IN_RETURN_KEY,
  isSignInPagePath,
  peekReturnPath,
  rememberReturnPath,
  returnPathFromState,
  safeReturnPath,
  takeReturnPath,
} from "./signInReturn";

afterEach(() => {
  sessionStorage.clear();
});

// #218: after signing in you are back where you were, the Scene you had open or the page that sent you.
describe("signInReturn", () => {
  it("keeps a path in this app, with its search and hash", () => {
    expect(safeReturnPath("/shared/abc")).toBe("/shared/abc");
    expect(safeReturnPath("/workspace/datasets/d1/files?q=a#top")).toBe("/workspace/datasets/d1/files?q=a#top");
  });

  it("sends anything that is not a path in this app to the Scene", () => {
    for (const path of [null, undefined, "", "scene", "https://example.com/x", "//example.com", "/\\example.com"]) {
      expect(safeReturnPath(path)).toBe("/scene");
    }
  });

  // #218 review: a tab or a newline between the slashes reads as another site's address.
  it("refuses control characters and whitespace anywhere in the path", () => {
    for (const path of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/ /evil.com", "/scene\u0000", "/a b"]) {
      expect(safeReturnPath(path)).toBe("/scene");
    }
  });

  it("never returns to the sign-in page itself", () => {
    expect(safeReturnPath("/login")).toBe("/scene");
    expect(safeReturnPath("/login?code=1")).toBe("/scene");
    expect(safeReturnPath("/login#x")).toBe("/scene");
  });

  it("knows the sign-in page by its router path, under the deploy's base path", () => {
    expect(isSignInPagePath("/login", "/")).toBe(true);
    expect(isSignInPagePath("/login/", "/")).toBe(true);
    expect(isSignInPagePath("/semantic-graph/login", "/semantic-graph/")).toBe(true);
    expect(isSignInPagePath("/scene", "/")).toBe(false);
    expect(isSignInPagePath("/login-help", "/")).toBe(false);
    expect(isSignInPagePath("/semantic-graph/scene", "/semantic-graph/")).toBe(false);
  });

  it("reads where the visitor came from out of the router state the gate and the Sign in link leave", () => {
    expect(returnPathFromState({ from: { pathname: "/shared/abc", search: "?a=1", hash: "#b" } })).toBe(
      "/shared/abc?a=1#b",
    );
    expect(returnPathFromState({ from: { pathname: "/scene" } })).toBe("/scene");
    expect(returnPathFromState(null)).toBeNull();
    expect(returnPathFromState({ from: "nowhere" })).toBeNull();
  });

  it("remembers the path across the provider's round trip, in this tab, and hands it back once", () => {
    rememberReturnPath("/shared/abc");
    expect(sessionStorage.getItem(SIGN_IN_RETURN_KEY)).toBe("/shared/abc");
    // A second try after a failed return reads it without spending it.
    expect(peekReturnPath()).toBe("/shared/abc");
    expect(takeReturnPath()).toBe("/shared/abc");
    expect(takeReturnPath()).toBeNull();
  });
});
