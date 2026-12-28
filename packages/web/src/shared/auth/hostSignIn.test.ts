// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const VERIFIER_KEY = "semantra.auth-code-verifier";

const fake = vi.hoisted(() => {
  const state = { realCode: "", started: 0, hold: null as Promise<void> | null };
  const client = {
    auth: {
      signInWithOAuth: vi.fn(async ({ provider }: { provider: string }) => {
        // As supabase-js does with flowType "pkce": the verifier is kept before the address is made.
        state.started += 1;
        localStorage.setItem("semantra.auth-code-verifier", `verifier-${state.started}`);
        return { data: { provider, url: "https://project.supabase.co/auth/v1/authorize?code_challenge=c" }, error: null };
      }),
      // As supabase-js does: the verifier is dropped on any answer, refused ones included.
      exchangeCodeForSession: vi.fn(async (code: string) => {
        // The answer comes back over the network; a test can hold it there.
        if (state.hold) await state.hold;
        localStorage.removeItem("semantra.auth-code-verifier");
        return code === state.realCode
          ? { data: { session: { user: { id: "u-1" } } }, error: null }
          : { data: { session: null }, error: new Error("invalid flow state, no valid flow state found") };
      }),
    },
  };
  return { state, client };
});
vi.mock("./loadSupabaseAuth", () => ({ loadSupabaseAuth: async () => ({ getSupabaseAuth: () => fake.client }) }));

import { onSignedInHere } from "./authStorage";
import { finishSignInThroughHost, forgetSignInThroughHost, signInThroughHost } from "./hostSignIn";

import { browserStorage } from "@/shared/host/browserStorage";
import { setHost } from "@/shared/host/currentHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

const STRAY = "0f8fad5b-d9cb-469f-a165-70867728950e";
const REAL = "6f1c2b8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f";

const host: HostPort = {
  kind: "obsidian",
  vault: createHostValue(null),
  activeNote: createHostValue<string | null>(null),
  theme: createHostValue({ mode: "dark" as const }),
  storage: browserStorage,
  onCommand: () => () => undefined,
  openExternal: vi.fn(),
};

let undoHost: () => void = () => undefined;

describe("signing in through the host (plugin spec R24)", () => {
  beforeEach(() => {
    undoHost = setHost(host);
    fake.state.realCode = REAL;
    fake.state.started = 0;
    fake.state.hold = null;
  });
  afterEach(() => {
    forgetSignInThroughHost();
    undoHost();
    localStorage.clear();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("never lets this window leave: every sign-in skips the browser redirect and goes to the host", async () => {
    await signInThroughHost("github");
    await signInThroughHost("google");
    for (const [options] of fake.client.auth.signInWithOAuth.mock.calls) {
      expect(options).toMatchObject({ options: { skipBrowserRedirect: true } });
    }
    expect(host.openExternal).toHaveBeenCalledTimes(2);
  });

  it("a stray or stale code does not cancel the sign-in under way: its verifier stays, and the real code signs in", async () => {
    const signedIn = vi.fn();
    const stop = onSignedInHere(signedIn);
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    await signInThroughHost("github");

    expect(await finishSignInThroughHost(STRAY)).toBe("refused");
    expect(localStorage.getItem(VERIFIER_KEY)).toBe("verifier-1");
    expect(await finishSignInThroughHost(STRAY)).toBe("ignored");

    expect(await finishSignInThroughHost(REAL)).toBe("signed-in");
    expect(signedIn).toHaveBeenCalledTimes(1);
    expect(await finishSignInThroughHost(REAL)).toBe("ignored");
    expect(fake.client.auth.exchangeCodeForSession.mock.calls).toEqual([[STRAY], [REAL]]);
    stop();
  });

  it("trades returns one after another, so a stray one in flight never drops the real one", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    await signInThroughHost("github");
    const outcomes = await Promise.all([finishSignInThroughHost(STRAY), finishSignInThroughHost(REAL)]);
    expect(outcomes).toEqual(["refused", "signed-in"]);
  });

  // F5: a stray code's trade still in flight when the person presses a provider again must not put
  // the old verifier back over the new one once its answer comes.
  it("a new sign-in started while a stray code is in flight keeps its own verifier", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    await signInThroughHost("github");
    let answer!: () => void;
    fake.state.hold = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const stray = finishSignInThroughHost(STRAY);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const again = signInThroughHost("github");
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer();
    expect(await stray).toBe("refused");
    expect(await again).toBeNull();
    fake.state.hold = null;
    expect(localStorage.getItem(VERIFIER_KEY)).toBe("verifier-2");
  });

  it("logs why a code was refused, and never the code", async () => {
    const said = [
      vi.spyOn(console, "debug").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "debug").mockImplementation(() => undefined),
    ];
    await signInThroughHost("github");
    await finishSignInThroughHost(STRAY);
    await finishSignInThroughHost("not a code");
    forgetSignInThroughHost();
    await finishSignInThroughHost(REAL);
    const text = said.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");
    expect(text).toContain("invalid flow state");
    expect(text).not.toContain(STRAY);
    expect(text).not.toContain(REAL);
    expect(text).not.toContain("verifier-1");
    expect(text).not.toContain("code_challenge");
  });
});
