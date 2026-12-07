// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openEntryInScene } from "./openEntryInScene";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

/** "Use it in the Scene" (#201): the drawer opens on the entry once the Scene shows, not while it is parked. */

beforeEach(() => {
  useSceneSessionStore.getState().hideScene();
  useDatasetsDrawerStore.setState({ open: false, face: "scene", openedEntryId: null, picks: 0 });
});
afterEach(() => {
  useSceneSessionStore.getState().hideScene();
});

describe("openEntryInScene", () => {
  it("waits for the Scene to show, then opens the drawer's Library face with the entry picked", () => {
    openEntryInScene("connector:wikidata");
    expect(useDatasetsDrawerStore.getState().open).toBe(false);

    useSceneSessionStore.getState().showScene();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({
      open: true,
      face: "library",
      openedEntryId: "connector:wikidata",
      picks: 1,
    });
  });

  it("opens it at once when the Scene is already showing", () => {
    useSceneSessionStore.getState().showScene();
    openEntryInScene("connector:graphify");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library", openedEntryId: "connector:graphify" });
  });
});

// #201 review: from a cold start, the Scene's first boot focuses its empty state's composer 50 ms
// after it mounts, and the drawer focuses itself as it opens. The person asked for the pane.
describe("focus after Use it in the Scene", () => {
  const nextFrames = (count: number) =>
    new Promise<void>((resolve) => {
      const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
      step(count);
    });

  /** The drawer's pane and the empty Scene's composer, as the Scene draws them. */
  const sceneParts = () => {
    const pane = document.createElement("section");
    pane.id = "datasets-drawer-pane";
    pane.tabIndex = -1;
    const composer = document.createElement("textarea");
    document.body.append(pane, composer);
    return { pane, composer };
  };

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("goes to the pane it opened, even when the Scene's first boot focuses its composer after", async () => {
    useSceneSessionStore.getState().showScene();
    const { pane, composer } = sceneParts();
    openEntryInScene("connector:graphify");
    await nextFrames(2);
    expect(document.activeElement).toBe(pane);
    // The empty state's autofocus, a moment later.
    composer.focus();
    await nextFrames(3);
    expect(document.activeElement).toBe(pane);
  });

  it("leaves focus where the person puts it: a key or a press ends the wait", async () => {
    useSceneSessionStore.getState().showScene();
    const { composer } = sceneParts();
    openEntryInScene("connector:graphify");
    await nextFrames(2);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    composer.focus();
    await nextFrames(3);
    expect(document.activeElement).toBe(composer);
  });
});

