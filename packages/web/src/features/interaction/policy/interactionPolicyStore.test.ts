// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const POINTER_COARSE_QUERY = "(pointer: coarse)";
const ANY_POINTER_COARSE_QUERY = "(any-pointer: coarse)";

type ChangeListener = (event: MediaQueryListEvent) => void;

/**
 * interactionPolicyStore reads its initial pointerCapability from the
 * shared oracle (shared/hooks/usePointerCapability.ts) at module-creation
 * time, and that oracle is itself a module-scope singleton. So, same as
 * usePointerCapability.test.ts, each test needs a fresh matchMedia mock
 * installed BEFORE a fresh copy of both modules is imported.
 */
const installMatchMediaMock = (initial: { pointerCoarse?: boolean } = {}) => {
  const matches: Record<string, boolean> = {
    [POINTER_COARSE_QUERY]: Boolean(initial.pointerCoarse),
    [ANY_POINTER_COARSE_QUERY]: false,
  };
  const listenersByQuery = new Map<string, Set<ChangeListener>>();

  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    if (!listenersByQuery.has(query)) listenersByQuery.set(query, new Set());
    return {
      get matches() {
        return matches[query] ?? false;
      },
      media: query,
      onchange: null,
      addEventListener: (_event: string, listener: ChangeListener) => {
        listenersByQuery.get(query)!.add(listener);
      },
      removeEventListener: (_event: string, listener: ChangeListener) => {
        listenersByQuery.get(query)!.delete(listener);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList;
  });

  return {
    fire: (query: string, value: boolean) => {
      matches[query] = value;
      listenersByQuery.get(query)?.forEach((listener) => listener({ matches: value, media: query } as MediaQueryListEvent));
    },
  };
};

describe("useInteractionPolicyStore pointerCapability", () => {
  beforeEach(() => {
    vi.resetModules();
    Object.defineProperty(window.navigator, "maxTouchPoints", { value: 0, configurable: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("initializes pointerCapability from the oracle", async () => {
    installMatchMediaMock({ pointerCoarse: true });

    const { useInteractionPolicyStore } = await import("./interactionPolicyStore");

    expect(useInteractionPolicyStore.getState().pointerCapability).toBe("coarse");
  });

  it("defaults to fine when no coarse pointer signal is present", async () => {
    installMatchMediaMock();

    const { useInteractionPolicyStore } = await import("./interactionPolicyStore");

    expect(useInteractionPolicyStore.getState().pointerCapability).toBe("fine");
  });

  it("stays in sync with the oracle when the underlying media query changes, without a reload", async () => {
    const mock = installMatchMediaMock();

    const { useInteractionPolicyStore } = await import("./interactionPolicyStore");
    expect(useInteractionPolicyStore.getState().pointerCapability).toBe("fine");

    mock.fire(POINTER_COARSE_QUERY, true);

    expect(useInteractionPolicyStore.getState().pointerCapability).toBe("coarse");
  });

  it("leaves the rest of the interaction policy shape untouched", async () => {
    installMatchMediaMock();

    const { useInteractionPolicyStore } = await import("./interactionPolicyStore");
    const { policy } = useInteractionPolicyStore.getState();

    expect(policy.lockCameraOn).toBe("dragStart");
    expect(policy.longPress).toEqual({ node: "explore-or-path", canvas: "arm-select" });
  });
});
