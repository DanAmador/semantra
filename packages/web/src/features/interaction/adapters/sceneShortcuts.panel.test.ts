// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SCENE_SHORTCUTS } from "./sceneShortcuts";

/** The rows whose matcher accepts `init`, pressed on `target` (so `event.target` is real). */
const matchingRows = (target: Element, init: KeyboardEventInit): string[] => {
  let ids: string[] = [];
  const listen = (event: Event) => {
    ids = SCENE_SHORTCUTS.filter((row) => row.matches(event as KeyboardEvent)).map((row) => row.id);
  };
  document.addEventListener("keydown", listen);
  target.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
  document.removeEventListener("keydown", listen);
  return ids;
};

describe("keys pressed inside a Panel belong to the Panel (R15)", () => {
  let inPanel: HTMLButtonElement;
  let bare: HTMLButtonElement;

  beforeEach(() => {
    document.body.innerHTML = `<section data-semantra-panel="physics"><button id="in-panel"></button></section><button id="bare"></button>`;
    inPanel = document.getElementById("in-panel") as HTMLButtonElement;
    bare = document.getElementById("bare") as HTMLButtonElement;
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("the Scene still takes Home, [ and Escape from a bare element", () => {
    expect(matchingRows(bare, { key: "Home" })).toContain("fit-all");
    expect(matchingRows(bare, { key: "[" })).toContain("previous-block");
    expect(matchingRows(bare, { key: "Escape" })).toContain("clear-selection");
  });

  it("the Scene leaves Home, [ and Escape to a Panel", () => {
    expect(matchingRows(inPanel, { key: "Home" })).not.toContain("fit-all");
    expect(matchingRows(inPanel, { key: "[" })).not.toContain("previous-block");
    expect(matchingRows(inPanel, { key: "Escape" })).not.toContain("clear-selection");
  });

  it("? opens the cheatsheet from a bare element but is left to a Panel", () => {
    expect(matchingRows(bare, { key: "?" })).toContain("open-cheatsheet");
    expect(matchingRows(inPanel, { key: "?" })).not.toContain("open-cheatsheet");
  });

  it("a chord still reaches the Scene from inside a Panel", () => {
    expect(matchingRows(inPanel, { key: "k", metaKey: true })).toContain("toggle-command-palette");
  });
});

describe("`/` inside a Panel (071)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("opens the palette from a bare element and is left to a Panel, as ? is", () => {
    document.body.innerHTML = `<section data-semantra-panel="physics"><button id="in-panel"></button></section><button id="bare"></button>`;
    expect(matchingRows(document.getElementById("bare")!, { key: "/" })).toContain("open-command-palette");
    expect(matchingRows(document.getElementById("in-panel")!, { key: "/" })).not.toContain("open-command-palette");
  });
});
