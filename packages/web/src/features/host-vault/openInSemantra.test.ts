import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const auth = vi.hoisted(() => {
  const state = { session: null as { user: { id: string } } | null, configured: true };
  const client = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: state.session }, error: null })),
      signInWithOAuth: vi.fn(async ({ provider }: { provider: string }) => ({
        data: { provider, url: `https://project.supabase.co/auth/v1/authorize?provider=${provider}&code_challenge=c` },
        error: null as Error | null,
      })),
      exchangeCodeForSession: vi.fn(async (_code: string) => {
        state.session = { user: { id: "u-1" } };
        return { data: { session: state.session, user: state.session.user }, error: null as Error | null };
      }),
    },
  };
  return { state, client };
});
vi.mock("@/shared/auth/loadSupabaseAuth", () => ({
  loadSupabaseAuth: async () => ({ getSupabaseAuth: () => (auth.state.configured ? auth.client : null) }),
}));
vi.mock("@/features/scene/saved/saveWorkspace", () => ({
  saveNewWorkspace: vi.fn(async (name: string) => ({ id: "w-1", name, updatedAt: "2026-10-26T00:00:00Z" })),
  saveOverWorkspace: vi.fn(async (id: string) => ({ id, name: "Kept", updatedAt: "2026-10-26T00:00:00Z" })),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(() => "toast-1"), dismiss: vi.fn() },
}));

import {
  OBSIDIAN_RETURN_URL,
  OPEN_IN_SEMANTRA_COPY,
  openInSemantra,
  signInThroughHost,
  startAuthReturn,
  useOpenInSemantraStore,
} from "./openInSemantra";

import { saveNewWorkspace, saveOverWorkspace } from "@/features/scene/saved/saveWorkspace";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { forgetSignInThroughHost } from "@/shared/auth/hostSignIn";
import { browserStorage } from "@/shared/host/browserStorage";
import { setHost } from "@/shared/host/currentHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

/** A Supabase auth code: a UUID today. */
const CODE = "6f1c2b8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f";

const makeHost = () => {
  const authListeners = new Set<(code: string) => void>();
  const openExternal = vi.fn();
  const host: HostPort = {
    kind: "obsidian",
    vault: createHostValue({ name: "Second Brain", notes: [] }),
    activeNote: createHostValue<string | null>(null),
    theme: createHostValue({ mode: "dark" as const }),
    storage: browserStorage,
    onCommand: () => () => undefined,
    openExternal,
    onAuthReturn: (listener) => {
      authListeners.add(listener);
      return () => {
        authListeners.delete(listener);
      };
    },
  };
  const fire = (code: string) => {
    for (const listener of [...authListeners]) listener(code);
  };
  return { host, openExternal, fire, listeners: authListeners };
};

let undoHost: () => void = () => undefined;
let stopReturn: () => void = () => undefined;

const setUp = () => {
  const fake = makeHost();
  undoHost = setHost(fake.host);
  stopReturn = startAuthReturn(fake.host);
  return fake;
};

/** Lets the exchange and the Save that follows it settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Open in Semantra and sign-in through the browser (plugin spec §13, R24, R25)", () => {
  beforeEach(() => {
    auth.state.session = null;
    auth.state.configured = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    stopReturn();
    forgetSignInThroughHost();
    undoHost();
    useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
    useSceneSessionStore.getState().setSavedWorkspace(null);
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("signed out, opens the sign-in dialog and saves nothing", async () => {
    const { openExternal } = setUp();
    await openInSemantra();
    expect(useOpenInSemantraStore.getState()).toMatchObject({ signInOpen: true, pending: true });
    expect(saveNewWorkspace).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("starts the provider's sign-in with PKCE, returning to the hosted page, in the system browser", async () => {
    const { openExternal } = setUp();
    expect(OBSIDIAN_RETURN_URL).toBe("https://graph.drevolan.com/obsidian-return.html");
    await signInThroughHost("github");
    expect(auth.client.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "github",
      options: { redirectTo: "https://graph.drevolan.com/obsidian-return.html", skipBrowserRedirect: true },
    });
    expect(openExternal).toHaveBeenCalledWith("https://project.supabase.co/auth/v1/authorize?provider=github&code_challenge=c");
  });

  it("on the return, trades the code once, closes the dialog, then saves the vault and opens it", async () => {
    const { openExternal, fire } = setUp();
    await openInSemantra();
    await signInThroughHost("github");
    fire(CODE);
    await settle();
    expect(auth.client.auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE);
    expect(useOpenInSemantraStore.getState()).toMatchObject({ signInOpen: false, pending: false });
    expect(saveNewWorkspace).toHaveBeenCalledWith("Vault · Second Brain");
    expect(openExternal).toHaveBeenLastCalledWith("https://graph.drevolan.com/w/w-1");
    expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w-1", name: "Vault · Second Brain" });

    // The same code again (a second click on the return page) is not traded again.
    fire(CODE);
    await settle();
    expect(auth.client.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it("signed in, saves and opens at once", async () => {
    auth.state.session = { user: { id: "u-1" } };
    const { openExternal } = setUp();
    await openInSemantra();
    expect(useOpenInSemantraStore.getState().signInOpen).toBe(false);
    expect(saveNewWorkspace).toHaveBeenCalledWith("Vault · Second Brain");
    expect(openExternal).toHaveBeenCalledWith("https://graph.drevolan.com/w/w-1");
  });

  it("signed in with a Workspace the Scene already holds, saves over it and opens it", async () => {
    auth.state.session = { user: { id: "u-1" } };
    useSceneSessionStore.getState().setSavedWorkspace({ id: "w-9", name: "Kept" });
    const { openExternal } = setUp();
    await openInSemantra();
    expect(saveOverWorkspace).toHaveBeenCalledWith("w-9");
    expect(saveNewWorkspace).not.toHaveBeenCalled();
    expect(openExternal).toHaveBeenCalledWith("https://graph.drevolan.com/w/w-9");
  });

  it("ignores a code that is not well formed, and one no sign-in here asked for", async () => {
    const { fire } = setUp();
    fire(CODE);
    await settle();
    expect(auth.client.auth.exchangeCodeForSession).not.toHaveBeenCalled();

    await signInThroughHost("google");
    fire("abc");
    fire(`${CODE}&do=show`);
    fire("");
    await settle();
    expect(auth.client.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("says a sign-in that cannot start did not start, and opens nothing", async () => {
    const { openExternal } = setUp();
    auth.client.auth.signInWithOAuth.mockResolvedValueOnce({ data: { provider: "github", url: "" }, error: new Error("boom") });
    expect(await signInThroughHost("github")).toBe("did-not-start");
    auth.client.auth.signInWithOAuth.mockResolvedValueOnce({
      data: { provider: "github", url: "http://project.supabase.co/auth/v1/authorize" },
      error: null,
    });
    expect(await signInThroughHost("github")).toBe("did-not-start");
    auth.state.configured = false;
    expect(await signInThroughHost("github")).toBe("not-set-up");
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("says the sign-in did not finish when the code is refused, and keeps the dialog open", async () => {
    const { fire } = setUp();
    await openInSemantra();
    await signInThroughHost("github");
    auth.client.auth.exchangeCodeForSession.mockResolvedValueOnce({ data: { session: null, user: null } as never, error: new Error("refused") });
    fire(CODE);
    await settle();
    expect(toast.error).toHaveBeenCalledWith("Sign-in did not finish. Try again.");
    expect(OPEN_IN_SEMANTRA_COPY.signInFailed).toBe("Sign-in did not finish. Try again.");
    expect(useOpenInSemantraStore.getState()).toMatchObject({ signInOpen: true, pending: true });
    expect(saveNewWorkspace).not.toHaveBeenCalled();
  });

  it("in a build with no platform (the local edition), says so and opens no dialog", async () => {
    auth.state.configured = false;
    const { openExternal } = setUp();
    await openInSemantra();
    expect(useOpenInSemantraStore.getState().signInOpen).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(OPEN_IN_SEMANTRA_COPY.notAvailable);
    expect(openExternal).not.toHaveBeenCalled();
  });

  // F6: the pane closed while the browser signs in. The plugin lives on and keeps the code; the
  // sign-in under way is not forgotten, so the code trades when the pane opens again.
  it("a code that comes back after the pane closed and opened again still signs in", async () => {
    const fake = setUp();
    await signInThroughHost("github");
    stopReturn();
    stopReturn = startAuthReturn(fake.host);
    fake.fire(CODE);
    await settle();
    expect(auth.client.auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("stops hearing the host's returns when stopped", () => {
    const { listeners } = setUp();
    expect(listeners.size).toBe(1);
    stopReturn();
    expect(listeners.size).toBe(0);
  });
});
