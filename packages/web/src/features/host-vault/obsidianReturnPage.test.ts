// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { OBSIDIAN_RETURN_PATH } from "@/shared/auth/hostSignIn";
import { AUTH_RETURN_CODE } from "@/shared/host/hostPort";

/**
 * The hosted page a browser sign-in comes back to (plugin spec §13, R24): it forwards the one-time
 * code to `obsidian://semantra?do=auth&code=`, and nothing else, anywhere else.
 */
const page = readFileSync(resolve(__dirname, "../../../public", OBSIDIAN_RETURN_PATH), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
const style = /<style>([\s\S]*?)<\/style>/.exec(page)![1]!;
const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** Runs the page's one script against its own markup, at `search`; where it sent the browser. */
const visit = (search: string) => {
  const document = new DOMParser().parseFromString(page, "text/html");
  const replace = vi.fn();
  const replaceState = vi.fn();
  const window = { location: { search, pathname: "/obsidian-return.html", replace }, history: { replaceState } };
  new Function("window", "document", script)(window, document);
  return {
    sentTo: replace.mock.calls.map(([url]) => url as string),
    back: document.getElementById("back")!.getAttribute("href"),
    message: document.getElementById("message")!.textContent,
    replaceState,
  };
};

const CODE = "6f1c2b8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f";

describe("obsidian-return.html", () => {
  it("sends the code, and only the code, back to Obsidian", () => {
    const result = visit(`?code=${CODE}&next=https://evil.example/&do=show`);
    expect(result.sentTo).toEqual([`obsidian://semantra?do=auth&code=${CODE}`]);
    expect(result.back).toBe(`obsidian://semantra?do=auth&code=${CODE}`);
    // The code leaves the address bar and the history entry.
    expect(result.replaceState).toHaveBeenCalledWith(null, "", "/obsidian-return.html");
  });

  it("forwards nothing for a missing, malformed or smuggling code, and says the sign-in did not finish", () => {
    for (const search of [
      "",
      "?error=access_denied&error_description=Denied",
      "?code=",
      "?code=short",
      `?code=${encodeURIComponent(`${CODE}&do=show&file=x`)}`,
      `?code=${encodeURIComponent(`${CODE}"><script>`)}`,
      `?code=${encodeURIComponent("https://evil.example/aaaaaaaaaaaaaaaa")}`,
    ]) {
      const result = visit(search);
      expect(result.sentTo).toEqual([]);
      expect(result.back).toBe("obsidian://");
      expect(result.message).toBe("Sign-in did not finish. Go back to Obsidian and try again.");
    }
  });

  it("holds the app's one rule for a code (AUTH_RETURN_CODE), which the plugin's handler uses too", () => {
    const literal = /!(\/\^.*?\$\/)\.test\(code\)/.exec(script)?.[1];
    expect(literal).toBe(`/${AUTH_RETURN_CODE.source}/`);
  });

  it("runs only its own script and style, under a strict policy", () => {
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page)![1]!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`script-src ${sha256(script)}`);
    expect(csp).toContain(`style-src ${sha256(style)}`);
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(page).not.toMatch(/innerHTML|document\.write|eval\(/);
  });
});
