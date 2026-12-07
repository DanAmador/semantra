import { beforeEach, describe, expect, it } from "vitest";

import {
  deterministicTypeColor,
  getDefaultVisualizationSettings,
  useGraphVisualStyleStore,
} from "./graphVisualStyleStore";
import { DEFAULT_SCENE_LOOK, lookedEdgeStyle, lookedNodeStyle, readSceneLook, SCENE_LOOK_LIMITS, type SceneLook } from "./sceneLook";

import { SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";

describe("graphVisualStyleStore", () => {
  beforeEach(() => {
    useGraphVisualStyleStore.getState().hydrate("project-a", { ...getDefaultVisualizationSettings(), look: undefined });
  });

  it("assigns deterministic type colors independent of load order", () => {
    const store = useGraphVisualStyleStore.getState();
    store.ensureTypeColors(["Person", "Place", "Event"]);
    const firstOrder = { ...useGraphVisualStyleStore.getState().typeColors };

    store.hydrate("project-a", getDefaultVisualizationSettings());
    useGraphVisualStyleStore.getState().ensureTypeColors(["Event", "Person", "Place"]);
    const secondOrder = { ...useGraphVisualStyleStore.getState().typeColors };

    expect(firstOrder).toEqual(secondOrder);
    expect(firstOrder.Person).toBe(deterministicTypeColor("Person"));
  });

  it("does not overwrite existing type colors when new source types arrive", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setTypeColor("Person", "#123456");
    store.ensureTypeColors(["Person", "Organization"]);

    expect(useGraphVisualStyleStore.getState().typeColors.Person).toBe("#123456");
    expect(useGraphVisualStyleStore.getState().typeColors.Organization).toBe(
      deterministicTypeColor("Organization"),
    );
  });

  it("merges one part of the look and keeps the rest", () => {
    useGraphVisualStyleStore.getState().setLook("node", { size: 2 });
    const { look } = useGraphVisualStyleStore.getState();
    expect(look.node).toEqual({ size: 2, opacity: 1, kinds: {} });
    expect(look.link).toEqual(DEFAULT_SCENE_LOOK.link);
  });

  it("holds the look to its ranges", () => {
    useGraphVisualStyleStore.getState().setLook("node", { size: 99, opacity: -1 });
    expect(useGraphVisualStyleStore.getState().look.node).toEqual({
      size: SCENE_LOOK_LIMITS.nodeSize.max,
      opacity: SCENE_LOOK_LIMITS.nodeOpacity.min,
      kinds: {},
    });
  });

  it("gives one kind its own size and opacity, on top of every node's, and drops it on null", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setLook("node", { size: 2 });
    store.setKindLook("code", { size: 0.5 });
    store.setKindLook("code", { opacity: 0.4 });
    const { look } = useGraphVisualStyleStore.getState();
    expect(look.node.kinds).toEqual({ code: { size: 0.5, opacity: 0.4 } });
    expect(lookedNodeStyle({ opacity: 1, sizeMultiplier: 1 }, look, "code")).toEqual({ opacity: 0.4, sizeMultiplier: 1 });
    expect(lookedNodeStyle({ opacity: 1, sizeMultiplier: 1 }, look, "concept")).toEqual({ opacity: 1, sizeMultiplier: 2 });

    useGraphVisualStyleStore.getState().setKindLook("code", null);
    expect(useGraphVisualStyleStore.getState().look.node.kinds).toEqual({});
  });

  it("gives one relation its own colour, width and opacity; an entry back at the defaults is dropped", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setRelationLook("calls", { color: "#AA3366", width: 2 });
    expect(useGraphVisualStyleStore.getState().look.link.relations).toEqual({ ...DEFAULT_SCENE_LOOK.link.relations, calls: { color: "#aa3366", width: 2 } });
    store.setRelationLook("calls", { width: 1, color: undefined });
    expect(useGraphVisualStyleStore.getState().look.link.relations).toEqual(DEFAULT_SCENE_LOOK.link.relations);
  });

  it("Reset puts every kind's and relation's look back too", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setKindLook("code", { size: 2 });
    store.setRelationLook("calls", { opacity: 0.5 });
    store.resetLook();
    expect(useGraphVisualStyleStore.getState().look).toEqual(DEFAULT_SCENE_LOOK);
  });

  it("resets one part of the look, or all of it", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setLook("node", { size: 2 });
    store.setLook("link", { width: 3, color: "#123456" });
    store.resetLook("link");
    expect(useGraphVisualStyleStore.getState().look.link).toEqual(DEFAULT_SCENE_LOOK.link);
    expect(useGraphVisualStyleStore.getState().look.node.size).toBe(2);
    useGraphVisualStyleStore.getState().resetLook();
    expect(useGraphVisualStyleStore.getState().look).toEqual(DEFAULT_SCENE_LOOK);
  });

  it("saves the look with the Workspace and reads it back", () => {
    const store = useGraphVisualStyleStore.getState();
    store.setLook("territory", { opacity: 1.5 });
    const saved = useGraphVisualStyleStore.getState().serialize();
    expect(saved.look?.territory.opacity).toBe(1.5);

    store.hydrate(null, { ...getDefaultVisualizationSettings(), look: undefined });
    expect(useGraphVisualStyleStore.getState().look).toEqual(DEFAULT_SCENE_LOOK);
    useGraphVisualStyleStore.getState().hydrate(null, saved);
    expect(useGraphVisualStyleStore.getState().look.territory.opacity).toBe(1.5);
  });

  it("has no setting for blended or bundled links: they are always so", () => {
    expect(DEFAULT_SCENE_LOOK.link).toEqual({ color: null, width: 1, opacity: 1, relations: {
        up: { color: "#d4a017" },
        related: { color: "#9b6bd6" },
        property: { color: "#7d8a9c" },
      },
    });
    expect("linkBundling" in SCENE_LOOK_LIMITS).toBe(false);
  });

  it("reads a look an earlier build saved with the switch as the look without it", () => {
    const saved = { link: { color: "#123456", blend: false, bundling: 0.2 } };
    expect(readSceneLook(saved).link).toEqual({ ...DEFAULT_SCENE_LOOK.link, color: "#123456" });
  });

  it("keeps the look when the Source's settings (which carry none) arrive", () => {
    useGraphVisualStyleStore.getState().setLook("node", { opacity: 0.5 });
    useGraphVisualStyleStore.getState().hydrate("project-a", getDefaultVisualizationSettings());
    expect(useGraphVisualStyleStore.getState().look.node.opacity).toBe(0.5);
  });

  it("reads a malformed saved look as the default, part by part", () => {
    expect(
      readSceneLook({
        node: { size: "big", kinds: { code: { size: 9 }, plain: { size: 1 } } },
        link: { color: "red", width: 2, relations: { calls: { color: "red", opacity: 0.5 } } },
      })
    ).toEqual({
      ...DEFAULT_SCENE_LOOK,
      node: { ...DEFAULT_SCENE_LOOK.node, kinds: { code: { size: SCENE_LOOK_LIMITS.nodeSize.max } } },
      link: { ...DEFAULT_SCENE_LOOK.link, width: 2, relations: { ...DEFAULT_SCENE_LOOK.link.relations, calls: { opacity: 0.5 } } },
    });
  });

  it("scales a node state's opacity and size, whatever the state", () => {
    const look = readSceneLook({ node: { size: 2, opacity: 0.5 } });
    expect(lookedNodeStyle({ opacity: 1, sizeMultiplier: 1.4 }, look)).toEqual({ opacity: 0.5, sizeMultiplier: 2.8 });
    expect(lookedNodeStyle({ opacity: 0.3, sizeMultiplier: 0.8 }, look)).toEqual({ opacity: 0.15, sizeMultiplier: 1.6 });
  });

  it("moves a doc saved on the ember theme onto the paper kind colours, keeping what the viewer picked", () => {
    const settings = getDefaultVisualizationSettings();
    settings.typeColors = { human: "#2ABFD4", mine: "#123456" };

    useGraphVisualStyleStore.getState().hydrate("project-a", settings);
    const state = useGraphVisualStyleStore.getState();

    expect(state.typeColors.human).toBe(SCENE_NODE_TYPE_PALETTE[0]);
    expect(state.typeColors.mine).toBe("#123456");
  });
});

describe("lookedEdgeStyle (#236)", () => {
  const look: SceneLook = {
    ...DEFAULT_SCENE_LOOK,
    link: { ...DEFAULT_SCENE_LOOK.link, color: "#aa3366", width: 0.4, opacity: 0.3 },
  };
  const style = { color: "#e0482a", width: 3.2, opacity: 1 };

  it("leaves a route as it is, in every visual style", () => {
    expect(lookedEdgeStyle("path", style, look)).toEqual(style);
  });

  it("still scales every other state's width and opacity, and colours rest and dimmed", () => {
    for (const state of ["default", "dimmed", "hovered", "active", "previewed"] as const) {
      const looked = lookedEdgeStyle(state, style, look);
      expect(looked.width).toBeCloseTo(3.2 * 0.4, 5);
      expect(looked.opacity).toBeCloseTo(0.3, 5);
      expect(looked.color).toBe(state === "default" || state === "dimmed" ? "#aa3366" : "#e0482a");
    }
  });
});
