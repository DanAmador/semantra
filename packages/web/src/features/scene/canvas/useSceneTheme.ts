import { renderQueue } from "./render/renderQueue";
import { SCENE_THEMES, type SceneTheme } from "./sceneTheme";

import { useThemeStore } from "@/shared/lib/theme/themeStore";

/** The active scene theme (#131): follows `<html data-theme>` via the theme store. */
export const useSceneTheme = (): SceneTheme => SCENE_THEMES[useThemeStore((state) => state.theme)];

/**
 * Calls `listener` with the active scene theme now and again whenever it
 * changes, without a React render: for GPU materials whose colours are
 * uniforms. Returns the unsubscribe function.
 */
export const subscribeSceneTheme = (listener: (theme: SceneTheme) => void): (() => void) => {
  listener(SCENE_THEMES[useThemeStore.getState().theme]);
  return useThemeStore.subscribe((state, previous) => {
    if (state.theme !== previous.theme) listener(SCENE_THEMES[state.theme]);
  });
};

/** Anything with a three.js colour, such as a `MeshBasicMaterial`. */
interface HasColor {
  color: { set: (value: string) => unknown };
}

/** A material and the theme colour it wears. */
export type SceneThemeColorBinding = readonly [HasColor, (theme: SceneTheme) => string];

/**
 * Keeps each material's colour on its theme colour: set now, and again on
 * every light/dark switch, then one frame is drawn to show it. For scene
 * chrome built from plain materials (label pills). Returns the unsubscribe
 * function, so it fits a `useEffect` directly.
 */
export const bindSceneThemeColors = (
  bindings: readonly SceneThemeColorBinding[],
  frameReason = "scene-theme-colors",
): (() => void) =>
  subscribeSceneTheme((theme) => {
    for (const [target, pick] of bindings) target.color.set(pick(theme));
    renderQueue.requestFrame(frameReason);
  });

/** The active scene theme right now, outside React (for a material's first colour). */
export const currentSceneTheme = (): SceneTheme => SCENE_THEMES[useThemeStore.getState().theme];
