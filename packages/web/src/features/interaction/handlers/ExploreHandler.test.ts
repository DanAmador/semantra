import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExploreHandler } from "./ExploreHandler";

import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useDockStore } from "@/features/scene/dock/dockStore";

const makeIntent = <T extends string>(
  type: T,
  extra: Record<string, unknown> = {}
): AllIntents =>
  ({
    type,
    pointer: { id: 1, source: "touch" },
    target: { type: "canvas", id: null },
    timestamp: Date.now(),
    modifiers: { shift: false, ctrl: false, alt: false, meta: false },
    ...extra,
  } as unknown as AllIntents);

describe("ExploreHandler (M-R6 branch a — release in place)", () => {
  let handler: ExploreHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    // Before the dock is ready an open waits in `pending`.
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    handler = new ExploreHandler();
  });

  it("canHandle only claims `explore` intents on a node target", () => {
    expect(
      handler.canHandle(makeIntent("explore", { target: { type: "node", id: "n1" } }))
    ).toBe(true);
    expect(
      handler.canHandle(makeIntent("explore", { target: { type: "canvas", id: null } }))
    ).toBe(false);
    expect(
      handler.canHandle(
        makeIntent("selectEnd", { target: { type: "node", id: "n1" }, wasDrag: false })
      )
    ).toBe(false);
  });

  it("handle opens Node Details and selects the node (same effect as the menu)", () => {
    const dispatchIntent = vi.spyOn(
      useInteractionHubStore.getState(),
      "dispatchIntent"
    );

    const handled = handler.handle(
      makeIntent("explore", { target: { type: "node", id: "n1" } })
    );

    expect(handled).toBe(true);
    // Node Details panel opened
    expect(useDockStore.getState().pending).toContain("node-details");
    // mode is "replace", not "add": Explore focuses the node so Node Details
    // always shows it, whereas "add" left the panel on the prior subject.
    expect(dispatchIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "selectEnd",
        target: { type: "node", id: "n1" },
        wasDrag: false,
        mode: "replace",
      })
    );
  });

  it("DX29: explore with a prior selection still dispatches replace-mode (focus follows Explore)", () => {
    const dispatchIntent = vi.spyOn(
      useInteractionHubStore.getState(),
      "dispatchIntent"
    );

    // Simulate an existing selection by exploring one node, then another.
    handler.handle(makeIntent("explore", { target: { type: "node", id: "nA" } }));
    handler.handle(makeIntent("explore", { target: { type: "node", id: "nB" } }));

    expect(dispatchIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "selectEnd",
        target: { type: "node", id: "nB" },
        mode: "replace",
      })
    );
  });

  it("handle ignores a non-node explore intent", () => {
    expect(
      handler.handle(makeIntent("explore", { target: { type: "canvas", id: null } }))
    ).toBe(false);
  });
});
