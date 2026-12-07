// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { appScopeRoots, inAppScope, isEventInAppScope, portalContainer, setAppScope } from "./appScope";

const keyOn = (target: EventTarget): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: "k", bubbles: true });
  Object.defineProperty(event, "target", { value: target });
  return event;
};

describe("appScope (plugin spec §5)", () => {
  let undo: () => void = () => undefined;
  afterEach(() => {
    undo();
    document.body.innerHTML = "";
  });

  it("counts every event as the app's while no scope is set (a browser tab)", () => {
    expect(isEventInAppScope(keyOn(document.body))).toBe(true);
    expect(portalContainer()).toBeUndefined();
    expect(appScopeRoots()).toEqual([]);
  });

  it("counts an event inside the root or the portals, and not one elsewhere in the host", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    const editor = document.body.appendChild(document.createElement("textarea"));
    const inside = root.appendChild(document.createElement("button"));
    const inPortal = portals.appendChild(document.createElement("div"));
    undo = setAppScope({ root, portals });
    expect(isEventInAppScope(keyOn(inside))).toBe(true);
    expect(isEventInAppScope(keyOn(inPortal))).toBe(true);
    expect(isEventInAppScope(keyOn(editor))).toBe(false);
    expect(portalContainer()).toBe(portals);
    expect(appScopeRoots()).toEqual([root, portals]);
  });

  it("counts a key on the body only when the last pointer went down inside the app", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("div"));
    undo = setAppScope({ root, portals });
    root.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(isEventInAppScope(keyOn(document.body))).toBe(true);
    outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(isEventInAppScope(keyOn(document.body))).toBe(false);
  });

  it("forgets the scope on undo", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    setAppScope({ root, portals })();
    expect(portalContainer()).toBeUndefined();
  });

  // Two mounts that overlap: whichever goes first, the one still mounted keeps its scope (F1).
  it("an undo in either order leaves the scope of the mount still standing", () => {
    const make = () => ({
      root: document.body.appendChild(document.createElement("div")),
      portals: document.body.appendChild(document.createElement("div")),
    });
    const first = make();
    const second = make();
    const undoFirst = setAppScope(first);
    const undoSecond = setAppScope(second);
    undoFirst();
    expect(portalContainer()).toBe(second.portals);
    expect(isEventInAppScope(keyOn(first.root))).toBe(false);
    second.root.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(isEventInAppScope(keyOn(document.body))).toBe(true);
    undoSecond();
    expect(portalContainer()).toBeUndefined();

    const undoA = setAppScope(first);
    const undoB = setAppScope(second);
    undoB();
    undoB();
    expect(portalContainer()).toBe(first.portals);
    first.root.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(isEventInAppScope(keyOn(document.body))).toBe(true);
    undoA();
    expect(portalContainer()).toBeUndefined();
  });

  it("inAppScope wraps a handler so it runs only for the app's events", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("textarea"));
    undo = setAppScope({ root, portals });
    const heard: string[] = [];
    const handler = inAppScope((event: KeyboardEvent) => heard.push(event.key));
    handler(keyOn(root));
    handler(keyOn(outside));
    expect(heard).toEqual(["k"]);
  });
});
