// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const POINTER_COARSE_QUERY = "(pointer: coarse)";
const ANY_POINTER_COARSE_QUERY = "(any-pointer: coarse)";

type ChangeListener = (event: MediaQueryListEvent) => void;

/**
 * The detector is a module-scope singleton that captures its initial capability the moment
 * the module is evaluated, so each test needs a fresh module imported after its mock is installed.
 */
const installMatchMediaMock = (initial: { pointerCoarse?: boolean; anyPointerCoarse?: boolean } = {}) => {
  const matches: Record<string, boolean> = {
    [POINTER_COARSE_QUERY]: Boolean(initial.pointerCoarse),
    [ANY_POINTER_COARSE_QUERY]: Boolean(initial.anyPointerCoarse),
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

const setMaxTouchPoints = (value: number) => {
  Object.defineProperty(window.navigator, "maxTouchPoints", {
    value,
    configurable: true,
  });
};

describe("usePointerCapability", () => {
  beforeEach(() => {
    vi.resetModules();
    setMaxTouchPoints(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports fine when neither pointer query matches and there are no touch points", async () => {
    installMatchMediaMock();

    const { getPointerCapability } = await import("./usePointerCapability");

    expect(getPointerCapability()).toBe("fine");
  });

  it("reports coarse when (pointer: coarse) matches", async () => {
    installMatchMediaMock({ pointerCoarse: true });

    const { getPointerCapability } = await import("./usePointerCapability");

    expect(getPointerCapability()).toBe("coarse");
  });

  it("falls back to (any-pointer: coarse) when the primary pointer query is fine", async () => {
    installMatchMediaMock({ anyPointerCoarse: true });

    const { getPointerCapability } = await import("./usePointerCapability");

    expect(getPointerCapability()).toBe("coarse");
  });

  it("falls back to maxTouchPoints when both media queries report fine", async () => {
    installMatchMediaMock();
    setMaxTouchPoints(1);

    const { getPointerCapability } = await import("./usePointerCapability");

    expect(getPointerCapability()).toBe("coarse");
  });

  it("flips reactively on a matchMedia change event, for both the hook and the getter", async () => {
    const mock = installMatchMediaMock();

    const { usePointerCapability, getPointerCapability } = await import("./usePointerCapability");
    const { result } = renderHook(() => usePointerCapability());

    expect(result.current).toBe("fine");
    expect(getPointerCapability()).toBe("fine");

    act(() => {
      mock.fire(POINTER_COARSE_QUERY, true);
    });

    expect(result.current).toBe("coarse");
    expect(getPointerCapability()).toBe("coarse");
  });
});
