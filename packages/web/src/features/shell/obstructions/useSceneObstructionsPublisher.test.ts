// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSceneObstructionsStore } from "./sceneObstructions";
import { useSceneObstructionsPublisher } from "./useSceneObstructionsPublisher";

import { SCENE_OBSTRUCTION_ATTR } from "@/shared/ui/sceneObstructionAttr";

/** jsdom lays nothing out: an element's box is what its `data-rect` ("x,y,width,height") says. */
const RECT_ATTR = "data-rect";
const rectOf = (element: Element): DOMRect => {
  const [x = 0, y = 0, width = 0, height = 0] = (element.getAttribute(RECT_ATTR) ?? "").split(",").map(Number);
  return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) } as DOMRect;
};

const el = (attrs: Record<string, string>, children: Element[] = []): HTMLElement => {
  const element = document.createElement("div");
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children);
  return element;
};
/** A piece of chrome: its zone's wrapper and the card inside it. */
const chrome = (id: string, rect: string) => el({ "data-scene-chrome": id }, [el({ [RECT_ATTR]: rect })]);

/** The zones grid of a 1280 by 800 Scene with a Dataset open grouped, as measured live (#206). */
const buildScene = () =>
  el({ "data-scene-zones": "", [RECT_ATTR]: "0,0,1280,800" }, [
    el({ "data-scene-row": "top", [RECT_ATTR]: "16,16,1248,165" }, [
      el({ "data-scene-zone": "top-left" }, [chrome("brand-card", "16,16,243,157")]),
      el({ "data-scene-zone": "top-right" }, [chrome("toolbar", "555,16,709,44"), chrome("view-cube-slot", "1172,68,92,92")]),
    ]),
    el({ "data-scene-zone": "right-dock" }, []),
    el({ "data-scene-zone": "timeline", [RECT_ATTR]: "16,578,1248,94" }, [
      chrome("run-feedback", "516,586,248,30"),
      chrome("timeline", "16,632,1248,40"),
    ]),
    el({ "data-scene-row": "bottom", [RECT_ATTR]: "16,680,1248,104" }, [
      el({ "data-scene-zone": "bottom-left" }, [chrome("kind-legend", "16,680,208,41")]),
      el({ "data-scene-zone": "bottom-right" }, [chrome("simulation", "1013,738,251,46")]),
    ]),
  ]);

/** One measure: the publisher batches to a frame, and a DOM change reaches it a microtask later. */
const nextMeasure = async () => {
  await Promise.resolve();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
};

const cards = () => useSceneObstructionsStore.getState().obstructions?.cards ?? [];
const hasCard = (x: number, y: number, width: number, height: number) =>
  cards().some((card) => card.x === x && card.y === y && card.width === width && card.height === height);

describe("useSceneObstructionsPublisher: the chrome, card by card (#206)", () => {
  let root: HTMLElement;
  let measures = 0;

  beforeEach(() => {
    measures = 0;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === root) measures += 1;
      return rectOf(this);
    });
    root = buildScene();
    document.body.append(root);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const mount = async () => {
    renderHook(() => useSceneObstructionsPublisher({ current: root }));
    await nextMeasure();
  };

  it("measures each piece of chrome in the top row, the timeline band and the bottom row as its own card", async () => {
    await mount();

    expect(cards()).toEqual([
      { x: 16, y: 16, width: 243, height: 157 },
      { x: 555, y: 16, width: 709, height: 44 },
      { x: 1172, y: 68, width: 92, height: 92 },
      { x: 16, y: 632, width: 1248, height: 40 },
      { x: 16, y: 680, width: 208, height: 41 },
      { x: 1013, y: 738, width: 251, height: 46 },
    ]);
    // The rows' edges are still there for what reads them (the drawer, the Blueprint's dock).
    expect(useSceneObstructionsStore.getState().obstructions).toMatchObject({ width: 1280, height: 800, top: 181, bottom: 578 });
  });

  it("leaves out the run notice, which is gone seconds after the run it reports", async () => {
    await mount();

    expect(hasCard(516, 586, 248, 30)).toBe(false);
  });

  it("counts an element that carries the obstruction mark, wherever it is in the document", async () => {
    const drawer = el({ [SCENE_OBSTRUCTION_ATTR]: "", [RECT_ATTR]: "16,190,384,420" });
    document.body.append(el({}, [drawer]));
    await mount();

    expect(hasCard(16, 190, 384, 420)).toBe(true);
  });

  it("measures again when a marked element appears, and again when it goes", async () => {
    await mount();
    expect(cards()).toHaveLength(6);

    // A drawer opens over the Scene, outside the zones grid.
    const drawer = el({ [RECT_ATTR]: "16,190,384,420" }, [el({})]);
    drawer.setAttribute(SCENE_OBSTRUCTION_ATTR, "");
    const host = el({});
    document.body.append(host);
    host.append(drawer);
    await nextMeasure();
    expect(hasCard(16, 190, 384, 420)).toBe(true);

    drawer.remove();
    await nextMeasure();
    expect(cards()).toHaveLength(6);
  });

  it("measures again when a marked element comes in inside a larger subtree, or takes the mark later", async () => {
    await mount();

    const pane = el({ [SCENE_OBSTRUCTION_ATTR]: "", [RECT_ATTR]: "408,190,492,420" });
    document.body.append(el({}, [el({}, [pane])]));
    await nextMeasure();
    expect(hasCard(408, 190, 492, 420)).toBe(true);

    const late = el({ [RECT_ATTR]: "900,300,100,100" });
    document.body.append(late);
    await nextMeasure();
    expect(hasCard(900, 300, 100, 100)).toBe(false);
    late.setAttribute(SCENE_OBSTRUCTION_ATTR, "");
    await nextMeasure();
    expect(hasCard(900, 300, 100, 100)).toBe(true);
  });

  it("counts a floated Panel, and follows it when it is dragged", async () => {
    await mount();
    const floated = el({ class: "dv-resize-container", [RECT_ATTR]: "700,200,300,300" });
    document.body.append(el({}, [floated]));
    await nextMeasure();
    expect(hasCard(700, 200, 300, 300)).toBe(true);

    floated.setAttribute(RECT_ATTR, "300,200,300,300");
    floated.style.left = "300px";
    await nextMeasure();
    expect(hasCard(300, 200, 300, 300)).toBe(true);
  });

  it("remeasures when an obstruction from another window appears", async () => {
    await mount();
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const foreign = frame.contentDocument!.createElement("div");
    foreign.setAttribute(SCENE_OBSTRUCTION_ATTR, "");
    foreign.setAttribute(RECT_ATTR, "20,200,300,400");
    foreign.getBoundingClientRect = () => rectOf(foreign);
    document.body.append(foreign);
    await nextMeasure();
    expect(hasCard(20, 200, 300, 400)).toBe(true);
  });

  it("does not measure for a DOM change that touches no marked element", async () => {
    await mount();
    const before = measures;

    document.body.append(el({}, [el({}), el({})]));
    await nextMeasure();

    expect(measures).toBe(before);
  });

  it("publishes nothing from a root that has left the document, so its empty box cannot move the drawer", async () => {
    await mount();
    const measured = useSceneObstructionsStore.getState().obstructions;
    expect(measured).toMatchObject({ top: 181, bottom: 578 });

    // The app's tree is replaced under a still-mounted chrome (a development reload): its root is
    // detached, and a measure is asked for (here by a marked element, in the app by the resize).
    root.remove();
    document.body.append(el({ [SCENE_OBSTRUCTION_ATTR]: "", [RECT_ATTR]: "0,0,10,10" }));
    await nextMeasure();

    expect(useSceneObstructionsStore.getState().obstructions).toBe(measured);
  });

  it("takes back only its own measure when it unmounts, not one another chrome published since", async () => {
    const first = renderHook(() => useSceneObstructionsPublisher({ current: root }));
    await nextMeasure();

    // A second chrome mounts over a different layout and publishes its own measure.
    const other = buildScene();
    other.querySelector('[data-scene-row="top"]')?.setAttribute(RECT_ATTR, "16,16,1248,100");
    document.body.append(other);
    renderHook(() => useSceneObstructionsPublisher({ current: other }));
    await nextMeasure();
    expect(useSceneObstructionsStore.getState().obstructions?.top).toBe(116);

    first.unmount();

    expect(useSceneObstructionsStore.getState().obstructions?.top).toBe(116);
  });

  it("clears what it published when the Scene's chrome unmounts", async () => {
    await mount();
    expect(useSceneObstructionsStore.getState().obstructions).not.toBeNull();

    cleanup();
    expect(useSceneObstructionsStore.getState().obstructions).toBeNull();
  });
});
