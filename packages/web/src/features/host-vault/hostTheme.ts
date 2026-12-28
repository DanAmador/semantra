import { SCENE_THEMES, type SceneTheme, type SceneThemeName } from "@/features/scene/canvas/sceneTheme";
import { appScopeRoots } from "@/shared/host/appScope";
import type { HostPort, HostTheme } from "@/shared/host/hostPort";
import { applyHostTheme, clearHostTheme, hostSceneTheme } from "@/shared/host/themeFromHost";
import { useThemeStore } from "@/shared/lib/theme/themeStore";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/** The Scene's own tables, kept to fill from and to give back when the host stops. */
const OWN_SCENE_THEMES: Readonly<Record<SceneThemeName, SceneTheme>> = { ...SCENE_THEMES };
/** The table every Scene reader looks up by mode name (`useSceneTheme`, `subscribeSceneTheme`). */
const sceneThemes = SCENE_THEMES as Record<SceneThemeName, SceneTheme>;
const otherMode = (mode: SceneThemeName): SceneThemeName => (mode === "dark" ? "light" : "dark");

/**
 * The host's theme on the app (plugin spec §9): on the scoped roots (the mount and its portal
 * container; both plugin editions mount natively). The app's theme store follows the mode, its
 * preference included, so its OS-scheme listener cannot put the browser's mode back over Obsidian's,
 * and whatever reads the store (the Scene's own colours) agrees. The preference is set on the store
 * only, never saved: a browser tab's own choice is untouched. Stopping gives the roots back bare.
 *
 * The Scene follows the host's colours too (ticket 230): the mode's entry in `SCENE_THEMES` becomes
 * the host's (`hostSceneTheme`). Scene readers re-read only when the mode name changes, so a new
 * theme in the same mode steps the store through the other name, with the same host colours, for one
 * task and back: React renders once in between, GPU materials hear both steps, and the canvas never
 * shows Semantra's own colours. Stopping gives the Scene its own tables back.
 */
export const startHostTheme = (host: HostPort): (() => void) => {
  const roots = appScopeRoots();
  let stepBack: ReturnType<typeof setTimeout> | undefined;
  /** A step still out: the store shows the other name, whose entry wears the host's colours. Take it back. */
  const cancelStep = () => {
    if (stepBack === undefined) return;
    clearTimeout(stepBack);
    stepBack = undefined;
    const shown = useThemeStore.getState().theme;
    sceneThemes[shown] = OWN_SCENE_THEMES[shown];
  };
  const apply = (theme: HostTheme) => {
    applyHostTheme(theme, roots);
    const mode = theme.mode;
    cancelStep();
    const scene = hostSceneTheme(theme, OWN_SCENE_THEMES[mode]);
    const changed = JSON.stringify(scene) !== JSON.stringify(sceneThemes[mode]);
    sceneThemes[mode] = scene;
    if (useThemeStore.getState().theme !== mode || !changed) {
      useThemeStore.setState({ preference: mode, theme: mode });
      return;
    }
    // Same mode, new colours: step through the other name, wearing the same colours, and back.
    sceneThemes[otherMode(mode)] = scene;
    useThemeStore.setState({ preference: mode, theme: otherMode(mode) });
    stepBack = setTimeout(() => {
      stepBack = undefined;
      sceneThemes[otherMode(mode)] = OWN_SCENE_THEMES[otherMode(mode)];
      useThemeStore.setState({ theme: mode });
    }, 0);
  };
  apply(host.theme.get());
  const unsubscribe = host.theme.subscribe(apply);
  return () => {
    unsubscribe();
    if (stepBack !== undefined) {
      cancelStep();
      useThemeStore.setState({ theme: otherMode(useThemeStore.getState().theme) });
    }
    sceneThemes.light = OWN_SCENE_THEMES.light;
    sceneThemes.dark = OWN_SCENE_THEMES.dark;
    clearHostTheme(roots);
  };
};
