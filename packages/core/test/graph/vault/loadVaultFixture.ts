import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import type { VaultFile } from "../../../src/graph/vault/vaultBundle";

/**
 * A vault fixture (`test/fixtures/vault/<name>`) as the files a vault read takes: every `.md` and
 * `.canvas` under it, by its vault-relative path with forward slashes. Test-only, so it may use `node:fs`;
 * it lives outside `src/` so core's `tsc` build never sees it.
 */
export const loadVaultFixture = (name: string): VaultFile[] => {
  const root = join(__dirname, "../../fixtures/vault", name);
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : /\.(md|canvas)$/.test(entry.name) ? [join(dir, entry.name)] : [],
    );
  return walk(root).map((file) => ({
    path: relative(root, file).split(sep).join("/"),
    text: readFileSync(file, "utf8"),
    modified: statSync(file).mtimeMs,
    size: statSync(file).size,
  }));
};
