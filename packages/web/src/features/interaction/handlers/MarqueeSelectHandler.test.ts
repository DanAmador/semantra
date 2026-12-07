import type { Vector3Like } from "three";
import { describe, expect, it, vi } from "vitest";

import {
  MarqueeSelectHandler,
  type MarqueeSelectHandlerDeps,
} from "./MarqueeSelectHandler";

import type {
  AllIntents,
  DragEndIntent,
  DragStartIntent,
  DragUpdateIntent,
} from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { PhasedInteractionRegistry } from "@/features/interaction/registry/PhasedInteractionRegistry";
import type { ScreenRect } from "@/features/interaction/utils/screenRectSelection";

const noModifiers = { shift: false, ctrl: false, alt: false, meta: false };

const dragStart = (overrides: {
  targetType?: "canvas" | "node";
  shift?: boolean;
  source?: "mouse" | "touch";
  x?: number;
  y?: number;
}): DragStartIntent =>
  ({
    type: "dragStart",
    target: { type: overrides.targetType ?? "canvas", id: null },
    worldAnchor: { x: 0, y: 0, z: 0 },
    screenPosition: { x: overrides.x ?? 0, y: overrides.y ?? 0 },
    pointer: { id: 1, source: overrides.source ?? "mouse" },
    timestamp: 0,
    modifiers: { ...noModifiers, shift: overrides.shift ?? false },
  }) as DragStartIntent;

const dragUpdate = (x: number, y: number): DragUpdateIntent =>
  ({
    type: "dragUpdate",
    target: { type: "canvas", id: null },
    screenPosition: { x, y },
    pointer: { id: 1, source: "mouse" },
    timestamp: 0,
    modifiers: { ...noModifiers },
  }) as DragUpdateIntent;

const dragEnd = (shift = false, source: "mouse" | "touch" = "mouse"): DragEndIntent =>
  ({
    type: "dragEnd",
    target: { type: "canvas", id: null },
    pointer: { id: 1, source },
    timestamp: 0,
    modifiers: { ...noModifiers, shift },
  }) as DragEndIntent;

interface Harness {
  handler: MarqueeSelectHandler;
  commit: ReturnType<typeof vi.fn>;
  setOverlayRect: ReturnType<typeof vi.fn>;
  acquire: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

const makeHarness = (overrides: Partial<MarqueeSelectHandlerDeps> = {}): Harness => {
  const commit = vi.fn();
  const setOverlayRect = vi.fn();
  const acquire = vi.fn();
  const release = vi.fn();

  // Three nodes laid out in screen space; the stub projector is identity.
  const world: Record<string, Vector3Like> = {
    a: { x: 10, y: 10, z: 0 },
    b: { x: 50, y: 50, z: 0 },
    c: { x: 500, y: 500, z: 0 },
  };

  const deps: MarqueeSelectHandlerDeps = {
    getCandidateNodeIds: () => Object.keys(world),
    readWorldPosition: (id) => world[id] ?? null,
    project: (w) => ({ x: w.x, y: w.y }),
    commit,
    isArmedForTouch: () => false,
    setOverlayRect,
    cameraLock: { acquire, release },
    ...overrides,
  };

  return { handler: new MarqueeSelectHandler(deps), commit, setOverlayRect, acquire, release };
};

describe("MarqueeSelectHandler — arbitration (canHandle)", () => {
  it("claims an armed (Shift) canvas dragStart", () => {
    const { handler } = makeHarness();
    expect(handler.canHandle(dragStart({ shift: true }))).toBe(true);
  });

  it("ignores an unarmed canvas dragStart (falls through to other handlers)", () => {
    const { handler } = makeHarness();
    expect(handler.canHandle(dragStart({ shift: false }))).toBe(false);
  });

  it("ignores a Shift dragStart that targets a node (node-drag keeps it)", () => {
    const { handler } = makeHarness();
    expect(handler.canHandle(dragStart({ shift: true, targetType: "node" }))).toBe(false);
  });

  it("arms on touch only when the selection tool is armed", () => {
    const off = makeHarness({ isArmedForTouch: () => false });
    expect(
      off.handler.canHandle(dragStart({ shift: false, source: "touch" })),
    ).toBe(false);

    const on = makeHarness({ isArmedForTouch: () => true });
    expect(
      on.handler.canHandle(dragStart({ shift: false, source: "touch" })),
    ).toBe(true);
  });

  it("does not own dragUpdate/dragEnd until a gesture is active", () => {
    const { handler } = makeHarness();
    expect(handler.canHandle(dragUpdate(1, 1))).toBe(false);
    expect(handler.canHandle(dragEnd())).toBe(false);

    handler.handle(dragStart({ shift: true }));
    expect(handler.canHandle(dragUpdate(1, 1))).toBe(true);
    expect(handler.canHandle(dragEnd())).toBe(true);
  });
});

describe("MarqueeSelectHandler — gesture lifecycle", () => {
  it("locks the camera on start and releases it on end", () => {
    const { handler, acquire, release } = makeHarness();
    handler.handle(dragStart({ shift: true }));
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();

    handler.handle(dragEnd());
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("feeds a normalized overlay rect while dragging and clears it on end", () => {
    const { handler, setOverlayRect } = makeHarness();
    handler.handle(dragStart({ shift: true, x: 100, y: 100 }));
    handler.handle(dragUpdate(20, 20)); // backwards drag

    const lastRect = setOverlayRect.mock.calls.at(-1)?.[0] as ScreenRect;
    expect(lastRect).toEqual({ minX: 20, minY: 20, maxX: 100, maxY: 100 });

    handler.handle(dragEnd());
    expect(setOverlayRect).toHaveBeenLastCalledWith(null);
  });
});

describe("MarqueeSelectHandler — commit modes", () => {
  it("commits contained nodes with replace by default", () => {
    const { handler, commit } = makeHarness();
    handler.handle(dragStart({ shift: true, x: 0, y: 0 }));
    handler.handle(dragUpdate(100, 100)); // covers a (10,10) & b (50,50), not c (500,500)
    handler.handle(dragEnd(false));

    expect(commit).toHaveBeenCalledTimes(1);
    const [ids, mode] = commit.mock.calls[0];
    expect([...ids].sort()).toEqual(["a", "b"]);
    expect(mode).toBe("replace");
  });

  it("commits with add when Shift is still held at release", () => {
    const { handler, commit } = makeHarness();
    handler.handle(dragStart({ shift: true, x: 0, y: 0 }));
    handler.handle(dragUpdate(100, 100));
    handler.handle(dragEnd(true));

    expect(commit.mock.calls[0][1]).toBe("add");
  });

  it("commits with replace on touch even without Shift (tool-mode default)", () => {
    const { handler, commit } = makeHarness({ isArmedForTouch: () => true });
    handler.handle(dragStart({ shift: false, source: "touch", x: 0, y: 0 }));
    handler.handle(dragUpdate(100, 100));
    handler.handle(dragEnd(false, "touch"));

    expect(commit.mock.calls[0][1]).toBe("replace");
  });
});

describe("MarqueeSelectHandler — live preview", () => {
  it("previews contained nodes on each update and clears the preview on end", () => {
    const setPreview = vi.fn();
    const { handler } = makeHarness({ setPreview });

    handler.handle(dragStart({ shift: true, x: 0, y: 0 }));
    handler.handle(dragUpdate(100, 100)); // covers a (10,10) & b (50,50), not c (500,500)

    const previewed = setPreview.mock.calls.at(-1)?.[0] as string[];
    expect([...previewed].sort()).toEqual(["a", "b"]);

    handler.handle(dragEnd(false));
    // Last call clears the preview so it hands off cleanly to the committed selection.
    expect(setPreview).toHaveBeenLastCalledWith([]);
  });

  it("clears the preview when an in-flight gesture is released (e.g. unmount)", () => {
    const setPreview = vi.fn();
    const { handler } = makeHarness({ setPreview });

    handler.handle(dragStart({ shift: true, x: 0, y: 0 }));
    handler.handle(dragUpdate(100, 100));
    setPreview.mockClear();

    handler.release();
    expect(setPreview).toHaveBeenLastCalledWith([]);
  });
});

describe("MarqueeSelectHandler — engine arbitration through the registry", () => {
  /** Minimal stand-in for the handlers that sit behind the marquee (node-drag etc.). */
  const makeSpyHandler = (): { handler: InteractionHandler; handle: ReturnType<typeof vi.fn> } => {
    const handle = vi.fn(() => true);
    return {
      handle,
      handler: { canHandle: (i: AllIntents) => i.type === "dragStart", handle },
    };
  };

  it("consumes an armed canvas drag before downstream handlers see it", () => {
    const registry = new PhasedInteractionRegistry();
    const { handler: marquee } = makeHarness();
    const spy = makeSpyHandler();

    // Marquee registered FIRST → lowest order → evaluated before the spy.
    registry.register("marquee", marquee);
    registry.register("nodeDragLike", spy.handler);

    const consumed = registry.handleIntent(dragStart({ shift: true }));
    expect(consumed).toBe(true);
    expect(spy.handle).not.toHaveBeenCalled();
  });

  it("lets an unarmed canvas drag fall through to downstream handlers", () => {
    const registry = new PhasedInteractionRegistry();
    const { handler: marquee } = makeHarness();
    const spy = makeSpyHandler();

    registry.register("marquee", marquee);
    registry.register("nodeDragLike", spy.handler);

    registry.handleIntent(dragStart({ shift: false }));
    expect(spy.handle).toHaveBeenCalledTimes(1);
  });
});
