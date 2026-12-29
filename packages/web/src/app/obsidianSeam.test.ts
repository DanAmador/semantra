// packages/web/src/app/obsidianSeam.test.ts
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
/** The lint rules are the repo root's ESLint config: a checkout without it (the public copy today) skips these. */
const hasLintConfig = existsSync(join(repoRoot, "eslint.config.mjs"));

/** The seam's messages for `source` linted as if it were the file at `relative` (from the repo root). */
const seamMessages = async (eslint: ESLint, source: string, relative: string): Promise<string[]> => {
  const [result] = await eslint.lintText(source, { filePath: `${repoRoot}${relative}` });
  return result.messages
    .filter((message) => message.ruleId === "no-restricted-imports")
    .map((message) => message.message);
};

describe.skipIf(!hasLintConfig)("the Obsidian seam (plugin spec §6)", () => {
  // With CI set, typescript-eslint reads a file's first lint from disk and not from the given text: let that one go by.
  beforeAll(async () => {
    await new ESLint({ cwd: repoRoot }).lintText("", { filePath: fileURLToPath(import.meta.url) });
  }, 120_000);

  it("bans importing obsidian anywhere in the app, and the dockview ban still holds", async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const filePath = fileURLToPath(import.meta.url);
    const [obsidian] = await eslint.lintText('import "obsidian";\n', { filePath });
    expect(obsidian.messages.filter((message) => message.ruleId === "no-restricted-imports").map((message) => message.message)).toEqual([
      expect.stringMatching(/packages\/obsidian-plugin\/src\/host/),
    ]);
    const [dockview] = await eslint.lintText('import "dockview-enterprise";\n', { filePath });
    expect(dockview.messages.some((message) => message.ruleId === "no-restricted-imports")).toBe(true);
  }, 120_000);

  // F4: the ban is the package, not any path that ends in "obsidian" (core's `./ready/obsidian`).
  it("bans the obsidian package and its subpaths, never a local module named obsidian", async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const places = [
      // The web block lints with types: the file must be one its tsconfig has (this one).
      "packages/web/src/app/obsidianSeam.test.ts",
      "packages/core/src/graph/adapters/seamFixture.ts",
      "packages/obsidian-plugin/test/seamFixture.ts",
    ];
    for (const place of places) {
      expect(await seamMessages(eslint, 'import "obsidian";\n', place)).toHaveLength(1);
      expect(await seamMessages(eslint, 'import "obsidian/canvas";\n', place)).toHaveLength(1);
      expect(await seamMessages(eslint, 'import "./ready/obsidian";\nimport "../obsidian";\n', place)).toEqual([]);
    }
  }, 120_000);
});
