import { describe, expect, it, vi } from "vitest";

import { DRAG_MENU_SUPPRESS_EXPIRY_MS, attachCameraDragMenuGuard } from "./cameraDragMenuGuard";

const makeControls = () => {
  const listeners = new Map<string, Set<() => void>>();
  const emit = (type: string) => {
    for (const listener of listeners.get(type) ?? []) listener();
  };
  return {
    addEventListener: (type: "controlstart" | "control" | "controlend", listener: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener);
    },
    removeEventListener: (type: "controlstart" | "control" | "controlend", listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    emit,
  };
};

/** A minimal `{ type: "blur" | "visibilitychange" }` shape is all the guard
 *  reads, matching `NodeDragHandler.test.ts`'s fake lifecycle bus: it stands
 *  in for `subscribePointerLifecycle` without touching real window/document
 *  listeners. */
interface FakeLifecycleEvent {
  type: "pointerup" | "pointercancel" | "visibilitychange" | "blur";
}

const makeLifecycleBus = () => {
  let subscriber: ((event: FakeLifecycleEvent) => void) | null = null;
  const subscribeLifecycle = ((sub: (event: FakeLifecycleEvent) => void) => {
    subscriber = sub;
    return () => {
      if (subscriber === sub) subscriber = null;
    };
  }) as unknown as Parameters<typeof attachCameraDragMenuGuard>[2];
  const fire = (type: FakeLifecycleEvent["type"]) => {
    subscriber?.({ type });
  };
  return { subscribeLifecycle, fire };
};

describe("attachCameraDragMenuGuard", () => {
  it("a camera drag that moves (a pan or an orbit) keeps the right-click menu suppressed, before the pointer comes up", () => {
    const controls = makeControls();
    const setSuppressed = vi.fn();
    const { subscribeLifecycle } = makeLifecycleBus();
    attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

    controls.emit("controlstart");
    controls.emit("control");
    controls.emit("control");

    // Armed while still dragging: the canvas (or a node) handles the
    // pointer-up (and would open its menu) before camera-controls reports
    // controlend.
    expect(setSuppressed).toHaveBeenCalledWith(true);
    expect(setSuppressed).not.toHaveBeenCalledWith(false);
  });

  it("a normal drag, then controlend, clears", () => {
    const controls = makeControls();
    const setSuppressed = vi.fn();
    const { subscribeLifecycle } = makeLifecycleBus();
    attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

    controls.emit("controlstart");
    controls.emit("control");
    setSuppressed.mockClear();
    controls.emit("controlend");
    controls.emit("control"); // stops renewing once ended

    expect(setSuppressed).toHaveBeenCalledTimes(1);
    expect(setSuppressed).toHaveBeenCalledWith(false);
  });

  it("a press and release without moving the camera leaves the menu alone", () => {
    const controls = makeControls();
    const setSuppressed = vi.fn();
    const { subscribeLifecycle } = makeLifecycleBus();
    attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

    controls.emit("controlstart");
    controls.emit("controlend");

    expect(setSuppressed).not.toHaveBeenCalled();
  });

  it("wheel zooms (control events with no drag bracket) are not drags", () => {
    const controls = makeControls();
    const setSuppressed = vi.fn();
    const { subscribeLifecycle } = makeLifecycleBus();
    attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

    controls.emit("control");
    controls.emit("control");

    expect(setSuppressed).not.toHaveBeenCalled();
  });

  it("detaches cleanly, disarming if the drag was still active", () => {
    const controls = makeControls();
    const setSuppressed = vi.fn();
    const { subscribeLifecycle } = makeLifecycleBus();
    const detach = attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

    controls.emit("controlstart");
    controls.emit("control");
    setSuppressed.mockClear();
    detach();

    expect(setSuppressed).toHaveBeenCalledTimes(1);
    expect(setSuppressed).toHaveBeenCalledWith(false);

    controls.emit("control");
    controls.emit("controlend");
    expect(setSuppressed).toHaveBeenCalledTimes(1);
  });

  // --- New-1 (camera-rereview-verdict.md): a dropped controlend must never
  // latch the suppression on for the rest of the session. -------------------

  describe("focus loss and the bounded expiry (New-1)", () => {
    it("drag start, then blur, clears the flag", () => {
      const controls = makeControls();
      const setSuppressed = vi.fn();
      const { subscribeLifecycle, fire } = makeLifecycleBus();
      attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

      controls.emit("controlstart");
      controls.emit("control");
      setSuppressed.mockClear();

      // The window loses focus mid-drag (tab switch, OS notification,
      // backgrounding) — the mouse button is released outside the browser,
      // so camera-controls' own pointerup-driven `controlend` never fires.
      fire("blur");

      expect(setSuppressed).toHaveBeenCalledTimes(1);
      expect(setSuppressed).toHaveBeenCalledWith(false);

      // controlend, if it ever does arrive late, is a no-op: already disarmed.
      setSuppressed.mockClear();
      controls.emit("controlend");
      expect(setSuppressed).not.toHaveBeenCalled();
    });

    it("drag start, then visibilitychange, clears the flag", () => {
      const controls = makeControls();
      const setSuppressed = vi.fn();
      const { subscribeLifecycle, fire } = makeLifecycleBus();
      attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

      controls.emit("controlstart");
      controls.emit("control");
      setSuppressed.mockClear();

      fire("visibilitychange");

      expect(setSuppressed).toHaveBeenCalledTimes(1);
      expect(setSuppressed).toHaveBeenCalledWith(false);
    });

    it("drag start, then no end event at all, clears after the expiry", () => {
      vi.useFakeTimers();
      try {
        const controls = makeControls();
        const setSuppressed = vi.fn();
        const { subscribeLifecycle } = makeLifecycleBus();
        attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

        controls.emit("controlstart");
        controls.emit("control");
        setSuppressed.mockClear();

        // Neither controlend nor a lifecycle event ever arrives: the
        // bounded, self-healing backstop takes over on its own.
        vi.advanceTimersByTime(DRAG_MENU_SUPPRESS_EXPIRY_MS - 1);
        expect(setSuppressed).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(setSuppressed).toHaveBeenCalledTimes(1);
        expect(setSuppressed).toHaveBeenCalledWith(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a renewed drag (repeated control events) keeps pushing the expiry out", () => {
      vi.useFakeTimers();
      try {
        const controls = makeControls();
        const setSuppressed = vi.fn();
        const { subscribeLifecycle } = makeLifecycleBus();
        attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

        controls.emit("controlstart");
        controls.emit("control");
        vi.advanceTimersByTime(DRAG_MENU_SUPPRESS_EXPIRY_MS - 1);
        controls.emit("control"); // renews before the backstop would fire
        setSuppressed.mockClear();

        vi.advanceTimersByTime(DRAG_MENU_SUPPRESS_EXPIRY_MS - 1);
        expect(setSuppressed).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("detaching unsubscribes from the lifecycle bus", () => {
      const controls = makeControls();
      const setSuppressed = vi.fn();
      const { subscribeLifecycle, fire } = makeLifecycleBus();
      const detach = attachCameraDragMenuGuard(controls, setSuppressed, subscribeLifecycle);

      controls.emit("controlstart");
      controls.emit("control");
      detach();
      setSuppressed.mockClear();

      fire("blur");
      expect(setSuppressed).not.toHaveBeenCalled();
    });
  });
});
