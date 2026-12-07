// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PHONE_QUERY, useIsPhone } from "@/shared/hooks/useIsPhone";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const stubWindow = (phone: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === PHONE_QUERY && phone,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("useIsPhone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows the window's width in the web app (no host)", () => {
    stubWindow(true);
    expect(renderHook(() => useIsPhone()).result.current).toBe(true);
    stubWindow(false);
    expect(renderHook(() => useIsPhone()).result.current).toBe(false);
  });

  it("is false inside a host even when the window is narrow: a narrow pane is Thin, not a phone", () => {
    stubWindow(true);
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    try {
      expect(renderHook(() => useIsPhone()).result.current).toBe(false);
    } finally {
      undoHost();
    }
    expect(renderHook(() => useIsPhone()).result.current).toBe(true);
  });
});
