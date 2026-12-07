// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { MeshBasicMaterial } from "three";
import { afterEach, describe, expect, it } from "vitest";

import { renderQueue } from "./render/renderQueue";
import { SCENE_THEMES, type SceneTheme } from "./sceneTheme";
import { bindSceneThemeColors, subscribeSceneTheme, useSceneTheme } from "./useSceneTheme";

import { useThemeStore } from "@/shared/lib/theme/themeStore";

afterEach(() => {
  cleanup();
  useThemeStore.getState().setPreference("system");
});

describe("the scene reads the active theme (#131)", () => {
  it("useSceneTheme follows light and dark without a reload", () => {
    useThemeStore.getState().setPreference("light");
    const { result } = renderHook(() => useSceneTheme());
    expect(result.current).toBe(SCENE_THEMES.light);
    act(() => useThemeStore.getState().setPreference("dark"));
    expect(result.current).toBe(SCENE_THEMES.dark);
  });

  it("subscribeSceneTheme hands GPU materials the theme now and on every switch, and stops when asked", () => {
    useThemeStore.getState().setPreference("light");
    const seen: SceneTheme[] = [];
    const stop = subscribeSceneTheme((theme) => seen.push(theme));
    expect(seen).toEqual([SCENE_THEMES.light]);

    useThemeStore.getState().toggleTheme();
    expect(seen).toEqual([SCENE_THEMES.light, SCENE_THEMES.dark]);

    // A change that keeps the same theme does not repaint.
    useThemeStore.getState().setPreference("dark");
    expect(seen).toHaveLength(2);

    stop();
    useThemeStore.getState().toggleTheme();
    expect(seen).toHaveLength(2);
  });

  it("bindSceneThemeColors keeps plain materials on their theme colours and asks for a frame", () => {
    useThemeStore.getState().setPreference("light");
    const pill = new MeshBasicMaterial({ color: "#000000" });
    const text = new MeshBasicMaterial({ color: "#000000" });
    const frames = renderQueue.getState().frameRequestCounter;
    const stop = bindSceneThemeColors([
      [pill, (theme) => theme.label.background],
      [text, (theme) => theme.label.text],
    ]);
    expect(`#${pill.color.getHexString()}`).toBe(SCENE_THEMES.light.label.background);
    expect(`#${text.color.getHexString()}`).toBe(SCENE_THEMES.light.label.text);

    useThemeStore.getState().toggleTheme();
    expect(`#${pill.color.getHexString()}`).toBe(SCENE_THEMES.dark.label.background);
    expect(`#${text.color.getHexString()}`).toBe(SCENE_THEMES.dark.label.text);
    expect(renderQueue.getState().frameRequestCounter).toBeGreaterThan(frames);

    stop();
    useThemeStore.getState().toggleTheme();
    expect(`#${pill.color.getHexString()}`).toBe(SCENE_THEMES.dark.label.background);
  });
});
