import { beforeEach, describe, expect, it } from "vitest";

import { useRestoreProgressStore } from "./restoreProgressStore";

const state = () => useRestoreProgressStore.getState();

beforeEach(() => {
  // Close any pass a previous test left open.
  while (state().active) state().finish();
});

describe("restoreProgressStore passes", () => {
  it("a pass with nothing to do never activates", () => {
    state().start(0);
    expect(state().active).toBe(false);
  });

  it("overlapping passes stay active until the LAST one finishes (StrictMode double-invoked restore)", () => {
    state().start(2);
    state().start(1);
    expect(state()).toMatchObject({ active: true, total: 3 });
    state().tick();
    state().finish();
    // One pass still draining: the scene is still restoring.
    expect(state()).toMatchObject({ active: true, total: 3, completed: 1 });
    state().finish();
    expect(state()).toMatchObject({ active: false, total: 0, completed: 0 });
  });

  it("a finish without an open pass is harmless", () => {
    state().finish();
    expect(state().active).toBe(false);
    state().start(1);
    expect(state().active).toBe(true);
  });
});
