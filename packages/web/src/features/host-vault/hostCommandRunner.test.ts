import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const imports = (text: string) => [...text.matchAll(/^import\s+(type\s+)?[^;]*?from\s+"([^"]+)";/gms)].map((match) => ({ typeOnly: Boolean(match[1]), from: match[2]! }));

/**
 * The Scene's drop target is on the browser app's eager path: what it imports from host-vault must
 * bring nothing Obsidian-specific with it (no vault sync, no commands, no vault Dataset code).
 */
describe("the drop's way into the host's commands stays light", () => {
  it("the runner imports nothing at runtime", () => {
    expect(imports(source("./hostCommandRunner.ts")).filter((entry) => !entry.typeOnly)).toEqual([]);
  });

  it("the drop hooks reach host-vault only through the runner", () => {
    const runtime = (path: string) => imports(source(path)).filter((entry) => !entry.typeOnly).map((entry) => entry.from);
    expect(runtime("./useHostDrop.ts").filter((from) => from.startsWith("./"))).toEqual(["./hostCommandRunner"]);
    expect(runtime("../datasets/model/useWindowFileDrop.ts").filter((from) => from.includes("host-vault/"))).toEqual([]);
    expect(runtime("../datasets/ui/SceneDatasetDropTarget.tsx").filter((from) => from.includes("host-vault/"))).toEqual(["@/features/host-vault/useHostDrop"]);
  });
});
