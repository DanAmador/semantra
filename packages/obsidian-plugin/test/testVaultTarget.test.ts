// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { testVaultTarget } from "../scripts/testVaultTarget.mjs";

// F17: where make:test-vault writes. pnpm forwards a literal `--`, and no one's home is a default.
describe("the test vault's folder (ticket 014)", () => {
  it("drops the `--` pnpm forwards, and takes the folder after it", () => {
    expect(testVaultTarget(["--", "/tmp/vault"], {})).toEqual({ dest: "/tmp/vault" });
    expect(testVaultTarget(["/tmp/vault"], {})).toEqual({ dest: "/tmp/vault" });
  });

  it("takes the folder from SEMANTRA_TEST_VAULT, and has no default of its own", () => {
    expect(testVaultTarget([], { SEMANTRA_TEST_VAULT: "/tmp/env-vault" })).toEqual({ dest: "/tmp/env-vault" });
    expect(testVaultTarget(["--"], {})).toEqual({ error: expect.stringContaining("SEMANTRA_TEST_VAULT") });
  });

  it("refuses the vault SEMANTRA_OWNER_VAULT names, and any folder inside it", () => {
    const env = { SEMANTRA_OWNER_VAULT: "/vaults/Mine" };
    expect(testVaultTarget(["/vaults/Mine"], env)).toEqual({ error: expect.stringContaining("owner's vault") });
    expect(testVaultTarget(["/vaults/Mine/sub"], env)).toEqual({ error: expect.stringContaining("owner's vault") });
    expect(testVaultTarget(["/vaults/Mine test"], env)).toEqual({ dest: "/vaults/Mine test" });
  });
});
