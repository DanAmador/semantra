// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useLiveReducedMotionRef } from "./useLiveReducedMotionRef";

describe("useLiveReducedMotionRef (M7 fix round 1, I1: reduced motion must be live, not mount-once)", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const mockMatchMedia = (initialMatches: boolean) => {
    let listener: ((event: MediaQueryListEvent) => void) | undefined;
    const removeEventListener = vi.fn();
    const mql = {
      matches: initialMatches,
      addEventListener: (_event: string, cb: (event: MediaQueryListEvent) => void) => {
        listener = cb;
      },
      removeEventListener,
    };
    window.matchMedia = vi.fn().mockReturnValue(mql) as unknown as typeof window.matchMedia;
    return {
      fireChange: (matches: boolean) => {
        mql.matches = matches;
        listener?.({ matches } as MediaQueryListEvent);
      },
      removeEventListener,
    };
  };

  it("starts at whatever the OS preference reads at mount", () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useLiveReducedMotionRef());
    expect(result.current.current).toBe(true);
  });

  it("updates the ref live when the OS preference changes mid-session (the fix: no remount needed)", () => {
    const { fireChange } = mockMatchMedia(false);
    const { result } = renderHook(() => useLiveReducedMotionRef());
    expect(result.current.current).toBe(false);

    act(() => fireChange(true));
    expect(result.current.current).toBe(true);

    act(() => fireChange(false));
    expect(result.current.current).toBe(false);
  });

  it("unsubscribes the media query listener on unmount", () => {
    const { removeEventListener } = mockMatchMedia(false);
    const { unmount } = renderHook(() => useLiveReducedMotionRef());
    unmount();
    expect(removeEventListener).toHaveBeenCalledTimes(1);
  });
});
