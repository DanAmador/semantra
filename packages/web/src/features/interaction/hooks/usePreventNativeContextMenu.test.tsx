// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// usePreventNativeContextMenu reads gl.domElement from useThree. We're
// testing platform-hygiene event wiring, not R3F itself, so stub useThree
// with a real <canvas> we control directly (mirrors Viewport.test.tsx's
// approach of stubbing @react-three/fiber rather than mounting a real
// WebGL-backed Canvas in jsdom).
const domElement = document.createElement("canvas");

vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (state: { gl: { domElement: HTMLCanvasElement } }) => unknown) =>
    selector({ gl: { domElement } }),
}));

import { usePreventNativeContextMenu } from "./usePreventNativeContextMenu";

const TestHarness = () => {
  usePreventNativeContextMenu();
  return null;
};

describe("usePreventNativeContextMenu", () => {
  afterEach(() => {
    cleanup();
  });

  it("suppresses a mouse-originated contextmenu (right-click, button 2)", () => {
    render(<TestHarness />);

    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    domElement.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it("suppresses a touch-originated contextmenu (long-press synthesizes button 0, no pointerType)", () => {
    render(<TestHarness />);

    // On real devices, a touch long-press that triggers the native context
    // menu (e.g. Android Chrome/Firefox) dispatches a plain MouseEvent with
    // button 0; there is no right-click button and no pointerType carried
    // on a "contextmenu" event (it's MouseEvent, not PointerEvent). This
    // simulates that shape to prove suppression isn't gated on button/origin.
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    domElement.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it("stops removing listeners after unmount (no leak, no late suppression)", () => {
    const { unmount } = render(<TestHarness />);
    unmount();

    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    domElement.dispatchEvent(event);

    // No listener left attached: nothing prevents this event post-unmount.
    expect(event.defaultPrevented).toBe(false);
  });
});
