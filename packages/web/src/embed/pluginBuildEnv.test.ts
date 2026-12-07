import { describe, expect, it } from "vitest";

import { missingPublicEnv, PUBLIC_ENV_KEYS } from "../../scripts/pluginBuildEnv";

describe("the public edition's build values (plugin spec R37)", () => {
  it("names each public value the build lacks", () => {
    expect(PUBLIC_ENV_KEYS).toEqual(["VITE_SERVER_URL", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]);
    expect(missingPublicEnv({})).toEqual(["VITE_SERVER_URL", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]);
    expect(missingPublicEnv({ VITE_SERVER_URL: "https://api", VITE_SUPABASE_URL: " ", VITE_SUPABASE_PUBLISHABLE_KEY: "k" })).toEqual(["VITE_SUPABASE_URL"]);
  });
});
