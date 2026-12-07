import { afterEach, describe, expect, it } from "vitest";

import { isSceneParked, useSceneSessionStore } from "./sceneSessionStore";

describe("isSceneParked", () => {
  afterEach(() => {
    useSceneSessionStore.setState({ sceneOpen: false, sceneVisible: false });
  });

  it("is false before the Scene first shows, so a Scene rendered on its own still hears keys", () => {
    expect(isSceneParked()).toBe(false);
  });

  it("is false while the Scene is on screen", () => {
    useSceneSessionStore.getState().showScene();
    expect(isSceneParked()).toBe(false);
  });

  it("is true once another page (Settings) hides a live Scene, and false again when it comes back", () => {
    const session = useSceneSessionStore.getState();
    session.showScene();
    session.hideScene();
    expect(isSceneParked()).toBe(true);
    session.showScene();
    expect(isSceneParked()).toBe(false);
  });
});
