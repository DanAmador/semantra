import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
/** The lint rules are the repo root's ESLint config: a checkout without it (the public copy today) skips the lint check. */
const hasLintConfig = existsSync(fileURLToPath(new URL("../../../../eslint.config.mjs", import.meta.url)));

describe("dockview guard rails (spec §1)", () => {
  it("pins dockview-react to 8.6.x", () => {
    const web = JSON.parse(read("../../package.json")) as { dependencies: Record<string, string> };
    expect(web.dependencies["dockview-react"]).toMatch(/^~8\.6\./);
  });

  it("pins dockview and dockview-core through the root overrides (R16)", () => {
    const overrides = read("../../../../pnpm-workspace.yaml").split(/^overrides:$/m)[1];
    expect(overrides).toMatch(/^ {2}dockview: ~8\.6\./m);
    expect(overrides).toMatch(/^ {2}dockview-core: ~8\.6\./m);
  });

  it("ships dockview's MIT licence verbatim as a third-party notice", () => {
    const notices = read("../../THIRD_PARTY_NOTICES.txt");
    const licence = read("../../node_modules/dockview-react/LICENCE.md").trim();
    expect(notices).toContain(licence);
    expect(notices).toMatch(/dockview/);
  });

  it.skipIf(!hasLintConfig)("bans the paid package: ESLint reports a real import of it under packages/web/src", async () => {
    const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
    const eslint = new ESLint({ cwd: repoRoot });
    // A real file under packages/web/src: the typed lint blocks parse only files its tsconfig includes.
    const filePath = fileURLToPath(import.meta.url);
    // With CI set, typescript-eslint reads a file's first lint from disk and not from the given text: let that one go by.
    await eslint.lintText("", { filePath });
    for (const source of ['import "dockview-enterprise";\n', 'import "dockview-enterprise/extra";\n']) {
      const [result] = await eslint.lintText(source, { filePath });
      const banned = result.messages.filter((message) => message.ruleId === "no-restricted-imports");
      expect(banned).toHaveLength(1);
      expect(banned[0].message).toMatch(/dockview-enterprise is a paid, proprietary package/);
    }
  }, 120_000);
});
