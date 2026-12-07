import type { DockviewApi } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDockStore } from "./dockStore";
import { bootDock, watchDock } from "./watchDock";

const fakeApi = () => {
  const handle = () => ({ dispose: vi.fn() });
  return {
    panels: [],
    groups: [],
    onDidAddPanel: handle,
    onDidRemovePanel: handle,
    onDidActivePanelChange: handle,
    onDidLayoutChange: handle,
    onDidAddGroup: handle,
    onDidRemoveGroup: handle,
    getEdgeGroup: () => undefined,
  } as unknown as DockviewApi;
};

describe("watchDock", () => {
  it("subscribes to Layout changes once, and unsubscribes when stopped", () => {
    const subscriptions: { dispose: ReturnType<typeof vi.fn> }[] = [];
    const layoutChange = vi.fn(() => {
      const subscription = { dispose: vi.fn() };
      subscriptions.push(subscription);
      return subscription;
    });
    const api = { ...fakeApi(), onDidLayoutChange: layoutChange } as unknown as DockviewApi;
    const stop = watchDock(api);
    expect(layoutChange).toHaveBeenCalledTimes(1);
    stop();
    expect(subscriptions[0]!.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("bootDock", () => {
  beforeEach(() => useDockStore.setState({ api: null, panels: [], pending: [] }));
  afterEach(() => vi.restoreAllMocks());

  it("registers the api, builds, flushes the queued opens, then watches, in that order", () => {
    const order: string[] = [];
    useDockStore.getState().queueOpen("physics");
    const api = fakeApi();
    bootDock(
      api,
      [],
      () => order.push(`build with api ${useDockStore.getState().api === api}`),
      (id) => order.push(`open ${id}`),
    );
    expect(order).toEqual(["build with api true", "open physics"]);
  });

  it("still flushes the opens and keeps the api when the build throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const opened: string[] = [];
    useDockStore.getState().queueOpen("physics");
    const api = fakeApi();
    const stop = bootDock(
      api,
      [],
      () => {
        throw new Error("bad layout");
      },
      (id) => opened.push(id),
    );
    expect(opened).toEqual(["physics"]);
    expect(useDockStore.getState().api).toBe(api);
    stop();
    expect(useDockStore.getState().api).toBeNull();
  });
});
