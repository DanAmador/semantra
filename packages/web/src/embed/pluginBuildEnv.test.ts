import { describe, expect, it } from "vitest";

import { accountEnvSet, ACCOUNT_ENV_KEYS } from "../../scripts/pluginBuildEnv";

describe("the public edition reads no account values (ticket 292)", () => {
  it("names each account value set, so the build refuses it", () => {
    expect(ACCOUNT_ENV_KEYS).toEqual([
      "VITE_SERVER_URL",
      "VITE_AUTH_MODE",
      "VITE_SUPABASE_URL",
      "VITE_SUPABASE_PUBLISHABLE_KEY",
      "VITE_SUPABASE_ANON_KEY",
    ]);
    expect(accountEnvSet({})).toEqual([]);
    expect(accountEnvSet({ VITE_STATIC: "true", VITE_SUPABASE_URL: " " })).toEqual([]);
    expect(accountEnvSet({ VITE_SUPABASE_URL: "https://x.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" })).toEqual([
      "VITE_SUPABASE_URL",
      "VITE_SUPABASE_PUBLISHABLE_KEY",
    ]);
  });
});
