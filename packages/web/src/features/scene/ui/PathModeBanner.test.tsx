// @vitest-environment jsdom
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Graph label lookup: a simple stub keyed by node id.
const labels: Record<string, string> = { n1: "Alan Turing" };
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: (selector: (s: unknown) => unknown) =>
    selector({
      brain: {
        graph: {
          hasNode: (id: string) => id in labels,
          getNodeAttribute: (id: string) => labels[id],
        },
      },
    }),
}));

import { PathModeBanner, describePathBanner } from "./PathModeBanner";

import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";

afterEach(() => {
  cleanup();
  useInteractivePathStore.getState().reset();
  vi.clearAllMocks();
});

describe("describePathBanner (EL6 slot progression)", () => {
  it("prompts for a start node when armed with no start", () => {
    expect(describePathBanner({ isActive: true })).toEqual({
      phase: "pick-start",
      message: "Pick a start node → then an end node · Esc cancels",
    });
  });

  it("prompts for an end node once a start is picked", () => {
    const state = describePathBanner({ isActive: true, startLabel: "Alan Turing" });
    expect(state?.phase).toBe("pick-end");
    expect(state?.message).toContain("Start: Alan Turing");
  });

  it("shows a cancel decay note over everything else", () => {
    expect(describePathBanner({ isActive: true, cancelling: true })).toEqual({
      phase: "cancelled",
      message: "Path cancelled",
    });
  });

  it("renders nothing when idle", () => {
    expect(describePathBanner({ isActive: false })).toBeNull();
  });
});

describe("PathModeBanner (EL6 chrome)", () => {
  it("is invisible until the gesture is armed", () => {
    const { container } = render(<PathModeBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("announces the armed mode and reflects the picked start", () => {
    render(<PathModeBanner />);
    act(() => useInteractivePathStore.getState().activate("n1"));
    expect(screen.getByText(/Start: Alan Turing/)).toBeTruthy();
  });

  it("fits a narrow Scene: the pill shrinks, and the message truncates with its full text as the title", () => {
    render(<PathModeBanner />);
    act(() => useInteractivePathStore.getState().activate("n1"));
    expect(screen.getByRole("status").className).toContain("max-w-full");
    const message = screen.getByText(/Start: Alan Turing/);
    expect(message.className).toContain("truncate");
    expect(message.getAttribute("title")).toBe("Start: Alan Turing → pick an end node · Esc cancels");
  });

  it("Cancel clears the armed state and acknowledges with a decay note", () => {
    render(<PathModeBanner />);
    act(() => useInteractivePathStore.getState().activate("n1"));

    fireEvent.click(screen.getByLabelText("Cancel path mode"));

    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(screen.getByText("Path cancelled")).toBeTruthy();
  });

  it("Escape cancels the armed gesture", () => {
    render(<PathModeBanner />);
    act(() => useInteractivePathStore.getState().activate("n1"));

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });

    expect(useInteractivePathStore.getState().isActive).toBe(false);
  });
});
