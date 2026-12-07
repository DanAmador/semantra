import type { SerializedDockview } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LAYOUT_STORAGE_KEY, useLayoutStore } from "./layoutStore";

const arrangement = { grid: { marker: 1 } } as unknown as SerializedDockview;

describe("useLayoutStore", () => {
  let backing: Map<string, string>;
  beforeEach(() => {
    backing = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    });
    useLayoutStore.setState({ active: null, current: null, kept: {}, sceneQueriesDue: [] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("choose sets both the choice and what is on screen", () => {
    useLayoutStore.getState().choose("query");
    expect(useLayoutStore.getState()).toMatchObject({ active: "query", current: "query" });
  });

  it("setCurrent sets only what is on screen: a starting Layout is not a choice", () => {
    useLayoutStore.getState().setCurrent("thin");
    expect(useLayoutStore.getState()).toMatchObject({ active: null, current: "thin" });
  });

  it("keeps an arrangement per Layout and resets one", () => {
    const { keep, reset } = useLayoutStore.getState();
    keep("explore", arrangement);
    keep("query", arrangement);
    reset("explore");
    expect(Object.keys(useLayoutStore.getState().kept)).toEqual(["query"]);
  });

  it("persists the choice and the kept arrangements, not what is on screen", () => {
    const { choose, keep } = useLayoutStore.getState();
    choose("inspect");
    keep("inspect", arrangement);
    const saved = JSON.parse(backing.get(LAYOUT_STORAGE_KEY) ?? "null") as { state: Record<string, unknown> };
    expect(LAYOUT_STORAGE_KEY).toBe("semantra.layouts.v1");
    expect(saved.state.active).toBe("inspect");
    expect(saved.state.kept).toEqual({ inspect: arrangement });
    expect(saved.state).not.toHaveProperty("current");
  });

  // Ticket 072, fix round 1: Scene Queries opens by default, and a Layout kept before it did gets it once.
  describe("the one-time Scene Queries migration (v0 to v1)", () => {
    const withPanels = (...ids: string[]) =>
      ({ grid: { marker: 1 }, panels: Object.fromEntries(ids.map((id) => [id, { id }])) }) as unknown as SerializedDockview;

    it("marks each kept docked Layout without Scene Queries, never Thin, and never one that has it", async () => {
      backing.set(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({
          state: {
            active: "explore",
            kept: {
              explore: withPanels("scene", "node-details"),
              query: withPanels("scene", "hierarchy-explorer", "datasets"),
              inspect: withPanels("scene", "datasets", "node-details"),
              thin: withPanels("scene", "node-details"),
            },
          },
          version: 0,
        }),
      );
      await useLayoutStore.persist.rehydrate();
      expect(useLayoutStore.getState().sceneQueriesDue).toEqual(["explore", "inspect"]);
      expect(useLayoutStore.getState().active).toBe("explore");
      const saved = JSON.parse(backing.get(LAYOUT_STORAGE_KEY) ?? "null") as { version: number; state: Record<string, unknown> };
      expect(saved.version).toBe(1);
      expect(saved.state.sceneQueriesDue).toEqual(["explore", "inspect"]);
    });

    it("marks nothing in a store already at v1, so a Layout the person closed it in stays closed", async () => {
      backing.set(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({ state: { active: null, kept: { explore: withPanels("scene", "node-details") }, sceneQueriesDue: [] }, version: 1 }),
      );
      await useLayoutStore.persist.rehydrate();
      expect(useLayoutStore.getState().sceneQueriesDue).toEqual([]);
    });

    it("takes a due Layout once, and Reset forgets it", () => {
      useLayoutStore.setState({ sceneQueriesDue: ["explore", "query"] });
      const { takeSceneQueriesDue, reset } = useLayoutStore.getState();
      expect(takeSceneQueriesDue("explore")).toBe(true);
      expect(takeSceneQueriesDue("explore")).toBe(false);
      reset("query");
      expect(useLayoutStore.getState().sceneQueriesDue).toEqual([]);
    });
  });
});
