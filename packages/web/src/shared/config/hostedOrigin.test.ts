import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { HOSTED_APP_ORIGIN } from "@/shared/config/routes";

/** The hosted address is typed in files that cannot import the constant; each must name the same origin. */
const at = (path: string) => fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));
const read = (path: string) => readFileSync(at(path), "utf8");
/**
 * The repo's README links the privacy page and Impressum there. The plugin's README names no drevolan.com
 * address at all (ticket 293, held by its own test). render.yaml is the hosted side's deploy file: in the
 * private repo, not in the public one.
 */
const FILES = ["README.md", "render.yaml"].filter(
  (file) => file !== "render.yaml" || existsSync(at(file)),
);
const ORIGINS = /https:\/\/[a-z0-9.-]*drevolan\.com/g;
const originsIn = (text: string) => new Set(text.match(ORIGINS));

describe("the hosted origin", () => {
  it.each(FILES)(
    "is the only drevolan.com origin %s names",
    (file) => {
      const found = originsIn(read(file));
      expect(found.size).toBeGreaterThan(0);
      expect([...found]).toEqual([HOSTED_APP_ORIGIN]);
    },
  );
});
