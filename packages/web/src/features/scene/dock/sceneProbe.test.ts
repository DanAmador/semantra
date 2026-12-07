import { beforeEach, describe, expect, it } from "vitest";

import { noteSceneMount, resetSceneProbe, sceneProbe, watchSceneGl } from "./sceneProbe";

describe("sceneProbe", () => {
  beforeEach(() => resetSceneProbe());

  it("counts mounts and unmounts", () => {
    const unmount = noteSceneMount({});
    expect(sceneProbe().mounts).toBe(1);
    unmount();
    expect(sceneProbe().unmounts).toBe(1);
  });

  it("does not count StrictMode's simulated remount of the same Scene", () => {
    const scene = {};
    const strictCleanup = noteSceneMount(scene);
    strictCleanup();
    noteSceneMount(scene);
    expect(sceneProbe()).toMatchObject({ mounts: 1, unmounts: 0 });
  });

  it("counts a real remount, which is a new Scene", () => {
    const first = noteSceneMount({});
    first();
    noteSceneMount({});
    expect(sceneProbe()).toMatchObject({ mounts: 2, unmounts: 1 });
  });

  it("counts lost and restored WebGL contexts on the Scene's drawing element", () => {
    const element = new EventTarget() as unknown as HTMLCanvasElement;
    const stop = watchSceneGl(element);
    element.dispatchEvent(new Event("webglcontextlost"));
    element.dispatchEvent(new Event("webglcontextrestored"));
    expect(sceneProbe()).toMatchObject({ contextLosses: 1, contextRestores: 1, glElement: element });
    stop();
    element.dispatchEvent(new Event("webglcontextlost"));
    expect(sceneProbe().contextLosses).toBe(1);
  });
});
