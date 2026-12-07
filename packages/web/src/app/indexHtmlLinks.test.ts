// @vitest-environment node
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * `index.html` links the files in `public/` (the tab icon, the social card) from the root, as
 * `/favicon.svg`, and Vite adds the base path in the build and in dev (`/semantic-graph/` on the
 * static demo). A `./favicon.svg` link is kept as written in the build, so on a nested route such
 * as `/shared/<slug>` the browser asks for `/shared/favicon.svg` and the SPA fallback answers with
 * HTML: no tab icon (#188). `%BASE_URL%favicon.svg` is no better, because the dev server adds the
 * base a second time. An absolute URL (a site URL for the card, once there is one) is fine.
 */

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../..");
const publicDir = resolve(webRoot, "public");
const indexHtml = readFileSync(resolve(webRoot, "index.html"), "utf8");

const isPublicFile = (path: string): boolean => {
  const file = resolve(publicDir, path);
  return file.startsWith(publicDir + sep) && existsSync(file) && statSync(file).isFile();
};

/** Every link in `html` that names a file in `public/`, as written and as the file it names. */
const publicFileLinks = (html: string): { value: string; file: string }[] =>
  [...html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/\b(?:href|src|content)="([^"]*)"/g)]
    .map((match) => match[1]!)
    .filter((value) => !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(value))
    .map((value) => ({ value, file: value.replace(/^%BASE_URL%/, "").replace(/^\.?\//, "").split(/[?#]/)[0]! }))
    .filter(({ file }) => file !== "" && isPublicFile(file));

/** The links to files in `public/` that are not written from the root. */
const unrooted = (html: string): string[] =>
  publicFileLinks(html)
    .filter(({ value, file }) => !value.startsWith(`/${file}`))
    .map(({ value }) => value);

const attribute = (pattern: RegExp): string | undefined => indexHtml.match(pattern)?.[1];

describe("index.html links files in public/ from the root (#188)", () => {
  it("links the tab icon and both social card images from the root", () => {
    const icon = attribute(/<link rel="icon"[^>]*\bhref="([^"]*)"/);
    const ogImage = attribute(/<meta property="og:image" content="([^"]*)"/);
    const twitterImage = attribute(/<meta name="twitter:image" content="([^"]*)"/);

    expect(icon).toBe("/favicon.svg");
    for (const card of [ogImage, twitterImage]) {
      expect(card).toMatch(/^(\/|https:\/\/)/);
      expect(card).toMatch(/\/og-card\.\w+$/);
    }
    expect(publicFileLinks(indexHtml).map(({ file }) => file)).toEqual(
      expect.arrayContaining(["favicon.svg", "og-card.svg"]),
    );
  });

  it("has no link to a file in public/ by a relative or %BASE_URL% path", () => {
    expect(unrooted(indexHtml)).toEqual([]);
  });

  it("still catches one", () => {
    const sample = [
      `<link rel="icon" href="./favicon.svg" />`,
      `<link rel="icon" href="favicon.svg" />`,
      `<meta property="og:image" content="%BASE_URL%og-card.svg" />`,
      `<link rel="icon" href="/favicon.svg" />`,
      `<meta name="twitter:image" content="https://example.test/og-card.svg" />`,
      `<script type="module" src="/src/main.tsx"></script>`,
      `<!-- <link rel="icon" href="./favicon.svg" /> -->`,
    ].join("\n");
    expect(unrooted(sample)).toEqual(["./favicon.svg", "favicon.svg", "%BASE_URL%og-card.svg"]);
  });
});
