// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const selectAndFocusNode = vi.fn();
vi.mock("@/features/command-palette/sceneNodeRows", () => ({ selectAndFocusNode: (id: string) => selectAndFocusNode(id) }));

import { AmbientCamera } from "./AmbientCamera";
import { AMBIENT_CONTROLS_ATTR, startAmbient, useAmbientStore } from "./ambientStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";

const initial = { ambient: useAmbientStore.getState(), graph: useGraphStore.getState() };

const stubReducedMotion = (reduce: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("The ambient camera (#150)", () => {
  beforeEach(() => {
    selectAndFocusNode.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useAmbientStore.setState(initial.ambient, true);
    useGraphStore.setState(initial.graph, true);
  });

  it.each([
    ["a pointer down", (target: Element) => fireEvent.pointerDown(target)],
    ["a wheel", (target: Element) => fireEvent.wheel(target)],
    ["a touch", (target: Element) => fireEvent.touchStart(target)],
    ["a key", (target: Element) => fireEvent.keyDown(target, { key: "a" })],
  ])("stops on %s anywhere on the page", (_name, input) => {
    render(<AmbientCamera />);
    act(() => startAmbient("orbit"));
    expect(useAmbientStore.getState().mode).toBe("orbit");
    act(() => input(document.body));
    expect(useAmbientStore.getState().mode).toBe("off");
  });

  it("keeps running while its own menu rows are set", () => {
    const { container } = render(
      <>
        <AmbientCamera />
        <div {...{ [AMBIENT_CONTROLS_ATTR]: "" }}>
          <button type="button">Lively</button>
        </div>
      </>,
    );
    act(() => startAmbient("orbit"));
    act(() => {
      fireEvent.pointerDown(container.querySelector("button")!);
    });
    expect(useAmbientStore.getState().mode).toBe("orbit");
  });

  it("does not start Orbit while the system asks for reduced motion", () => {
    stubReducedMotion(true);
    startAmbient("orbit");
    expect(useAmbientStore.getState().mode).toBe("off");
    startAmbient("wander");
    expect(useAmbientStore.getState().mode).toBe("wander");
  });

  it("runs one mode at a time", () => {
    startAmbient("orbit");
    startAmbient("wander");
    expect(useAmbientStore.getState().mode).toBe("wander");
  });

  it("Wander selects a shown node at once, then every few seconds, with a progress bar", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({
      nodes: [
        { id: "a", label: "A", type: null },
        { id: "b", label: "B", type: null },
      ],
      links: [{ id: "ab", source: "a", target: "b", type: "links_to" }],
    });
    useGraphStore.setState({ brain });
    vi.useFakeTimers();
    useAmbientStore.setState({ wanderPaceS: 2, wanderStyle: "trails" });

    const { container } = render(<AmbientCamera />);
    act(() => startAmbient("wander"));
    expect(container.querySelector("[data-ambient-progress]")).not.toBeNull();
    expect(selectAndFocusNode).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(selectAndFocusNode).toHaveBeenCalledTimes(2);
    const [[first], [second]] = selectAndFocusNode.mock.calls as [[string], [string]];
    expect(new Set([first, second])).toEqual(new Set(["a", "b"]));
  });
});
