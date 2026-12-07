import type { Session } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { toAuthSession } from "./accountSession";

const session = (metadata: Record<string, unknown>, email: string | null = "jana@example.com") =>
  ({
    access_token: "token",
    user: { id: "u1", email: email ?? undefined, user_metadata: metadata },
  }) as unknown as Session;

// #218: the app's session from Supabase's, with the name the provider gave.
describe("toAuthSession", () => {
  it("turns Supabase's session into the app's, with the name the provider gave", () => {
    expect(toAuthSession(null)).toBeNull();
    // Google's full_name, then GitHub's name, then its user_name.
    expect(toAuthSession(session({ full_name: "Jana Weber", name: "J" }))).toEqual({
      user: { id: "u1", email: "jana@example.com", name: "Jana Weber" },
      accessToken: "token",
      isStub: false,
    });
    expect(toAuthSession(session({ name: "Jana Weber" }))?.user.name).toBe("Jana Weber");
    expect(toAuthSession(session({ user_name: "janaw" }))?.user.name).toBe("janaw");
    expect(toAuthSession(session({}, null))?.user).toEqual({ id: "u1", email: null, name: null });
    expect(toAuthSession(session({ full_name: "   " }))?.user.name).toBeNull();
  });
});
