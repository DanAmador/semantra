// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { setAppScope } from "./appScope";
import { browserHost } from "./browserHost";
import { createHostValue, type HostTheme } from "./hostPort";
import { HOST_EDGE_REST_OPACITY, HOST_NODE_TINT, hostSceneTheme } from "./themeFromHost";

import { startHostTheme } from "@/features/host-vault/hostTheme";
import { SCENE_THEMES, type SceneTheme } from "@/features/scene/canvas/sceneTheme";
import { currentSceneTheme, subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

const OWN = { ...SCENE_THEMES };

const OBSIDIAN_DARK: HostTheme = {
  mode: "dark",
  colors: {
    background: "rgb(30, 30, 30)",
    surface: "rgb(38, 38, 38)",
    text: "rgb(218, 218, 218)",
    accent: "rgb(138, 92, 245)",
    graphNode: "rgb(153, 153, 153)",
    graphLine: "rgb(64, 64, 64)",
    graphFocused: "rgb(168, 130, 255)",
  },
};

/** A community theme in the same mode: same roles, other colours (a Nord-like palette). */
const COMMUNITY_DARK: HostTheme = {
  mode: "dark",
  colors: {
    background: "rgb(46, 52, 64)",
    surface: "rgb(59, 66, 82)",
    text: "rgb(236, 239, 244)",
    accent: "rgb(136, 192, 208)",
    graphNode: "rgb(129, 161, 193)",
    graphLine: "rgba(216, 222, 233, 0.25)",
  },
};

const OBSIDIAN_LIGHT: HostTheme = {
  mode: "light",
  colors: { background: "#ffffff", text: "#222222", graphNode: "#5c5c5c", graphLine: "#e3e3e3", accent: "#8a5cf5" },
};

describe("the Scene's colours from the host's theme (ticket 230)", () => {
  it("takes the canvas, marks, links, dot tint and signal from the host's roles", () => {
    const scene = hostSceneTheme(OBSIDIAN_DARK, OWN.dark);
    expect(scene.name).toBe("dark");
    expect(scene.background).toBe("#1e1e1e");
    expect(scene.ink).toBe("#dadada");
    expect(scene.edge.rest).toBe("#404040");
    expect(scene.edge.restOpacity).toBe(HOST_EDGE_REST_OPACITY);
    expect(scene.node.color.tintColor).toBe("#999999");
    expect(scene.node.color.tintAmount).toBe(HOST_NODE_TINT);
    expect(scene.signal).toBe("#a882ff");
    expect(scene.edge.selection).toBe("#a882ff");
    expect(scene.label.background).toBe("#262626");
  });

  it("falls back to the accent for the signal, and lays a see-through link colour over the background", () => {
    const scene = hostSceneTheme(COMMUNITY_DARK, OWN.dark);
    expect(scene.signal).toBe("#88c0d0");
    // 25% of (216, 222, 233) over (46, 52, 64).
    expect(scene.edge.rest).toBe("#595f6a");
  });

  it("keeps the Scene's own value for every role the host omits", () => {
    const scene = hostSceneTheme({ mode: "light" }, OWN.light);
    expect(scene).toEqual(OWN.light);
  });
});

describe("the Scene follows the host's theme live (ticket 230)", () => {
  afterEach(() => {
    vi.useRealTimers();
    useThemeStore.setState({ preference: "system", systemTheme: "light", theme: "light" });
    document.body.innerHTML = "";
  });

  const setup = (initial: HostTheme) => {
    const root = document.body.appendChild(document.createElement("div"));
    const undoScope = setAppScope({ root, portals: root });
    const theme = createHostValue<HostTheme>(initial);
    const stop = startHostTheme({ ...browserHost, kind: "obsidian", theme });
    return {
      theme,
      stop: () => {
        stop();
        undoScope();
      },
    };
  };

  it("reads the host's colours at start, on a mode switch, and on a new theme in the same mode", () => {
    vi.useFakeTimers();
    const heard: SceneTheme[] = [];
    const { theme, stop } = setup(OBSIDIAN_LIGHT);
    const unsubscribe = subscribeSceneTheme((scene) => heard.push(scene));
    expect(currentSceneTheme().background).toBe("#ffffff");
    expect(heard.at(-1)?.background).toBe("#ffffff");

    theme.set(OBSIDIAN_DARK);
    expect(currentSceneTheme().background).toBe("#1e1e1e");
    expect(heard.at(-1)?.background).toBe("#1e1e1e");

    // Same mode, new colours: GPU listeners hear them at once, and never Semantra's own canvas.
    const before = heard.length;
    theme.set(COMMUNITY_DARK);
    expect(heard.at(-1)?.background).toBe("#2e3440");
    expect(currentSceneTheme().background).toBe("#2e3440");
    vi.runAllTimers();
    expect(useThemeStore.getState().theme).toBe("dark");
    expect(currentSceneTheme().background).toBe("#2e3440");
    const stepped = heard.slice(before);
    expect(stepped.every((scene) => scene.background === "#2e3440")).toBe(true);

    // The same colours again re-read nothing.
    const settled = heard.length;
    theme.set({ ...COMMUNITY_DARK });
    vi.runAllTimers();
    expect(heard.length).toBe(settled);

    unsubscribe();
    stop();
  });

  it("gives the Scene its own colours back when it stops, a step still out included", () => {
    vi.useFakeTimers();
    const { theme, stop } = setup(OBSIDIAN_DARK);
    theme.set(COMMUNITY_DARK);
    stop();
    vi.runAllTimers();
    expect(SCENE_THEMES.light).toBe(OWN.light);
    expect(SCENE_THEMES.dark).toBe(OWN.dark);
    expect(useThemeStore.getState().theme).toBe("dark");
    expect(currentSceneTheme()).toBe(OWN.dark);
  });
});
