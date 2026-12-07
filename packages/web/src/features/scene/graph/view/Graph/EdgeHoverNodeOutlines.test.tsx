// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { edgeHoverOutlineColor, useEdgeHoverOutlineMaterial } from "./EdgeHoverNodeOutlines";

import { SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

afterEach(() => {
  cleanup();
  useThemeStore.getState().setPreference("system");
});

const hexOf = (material: ReturnType<typeof useEdgeHoverOutlineMaterial>) => `#${material.color.getHexString()}`;

describe("the edge-hover endpoint outline follows light and dark (audit D8)", () => {
  it("wears the theme's highlight, and a live switch to dark repaints it without a remount", () => {
    useThemeStore.getState().setPreference("light");
    const { result } = renderHook(() => useEdgeHoverOutlineMaterial());
    const material = result.current;
    expect(hexOf(material)).toBe(SCENE_THEMES.light.edge.highlight);

    act(() => useThemeStore.getState().setPreference("dark"));
    // The same material, now the dark theme's highlight (paper), not the light ink on the ink canvas.
    expect(result.current).toBe(material);
    expect(hexOf(material)).toBe(SCENE_THEMES.dark.edge.highlight);
    expect(hexOf(material)).not.toBe(SCENE_THEMES.light.edge.highlight);

    act(() => useThemeStore.getState().setPreference("light"));
    expect(hexOf(material)).toBe(SCENE_THEMES.light.edge.highlight);
  });

  it("mounted in dark, it starts dark", () => {
    useThemeStore.getState().setPreference("dark");
    const { result } = renderHook(() => useEdgeHoverOutlineMaterial());
    expect(hexOf(result.current)).toBe(edgeHoverOutlineColor(SCENE_THEMES.dark));
  });

  it("stops following the theme once unmounted", () => {
    useThemeStore.getState().setPreference("light");
    const { result, unmount } = renderHook(() => useEdgeHoverOutlineMaterial());
    const material = result.current;
    unmount();
    useThemeStore.getState().setPreference("dark");
    expect(hexOf(material)).toBe(SCENE_THEMES.light.edge.highlight);
  });
});
