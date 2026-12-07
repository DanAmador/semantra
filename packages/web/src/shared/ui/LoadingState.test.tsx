// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LoadingState } from "./LoadingState";

afterEach(cleanup);

describe("LoadingState", () => {
  it("renders a spinning Loader2 with an optional message for the spinner variant", () => {
    const { container } = render(<LoadingState variant="spinner" size="md" message="Loading schema…" />);
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg?.classList.contains("animate-spin")).toBe(true);
    expect(screen.getByText("Loading schema…")).toBeTruthy();
  });

  it("renders no message text when message is omitted", () => {
    const { container } = render(<LoadingState variant="spinner" size="sm" />);
    expect(container.querySelector("span")).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("sizes the spinner glyph by the size prop", () => {
    const { container: sm } = render(<LoadingState variant="spinner" size="sm" />);
    const { container: md } = render(<LoadingState variant="spinner" size="md" />);
    expect(sm.querySelector("svg")?.classList.contains("h-3.5")).toBe(true);
    expect(md.querySelector("svg")?.classList.contains("size-4")).toBe(true);
  });

  it("renders a stack of pulsing skeleton bars for the skeleton variant", () => {
    const { container } = render(<LoadingState variant="skeleton" />);
    const bars = container.querySelectorAll(".animate-pulse");
    expect(bars.length).toBe(3);
  });

  it("exposes a status role with an accessible label for both variants", () => {
    const spinnerRender = render(
      <LoadingState variant="spinner" message="Reading the source graph…" />,
    );
    expect(spinnerRender.getByRole("status").getAttribute("aria-label")).toBe(
      "Reading the source graph…",
    );
    spinnerRender.unmount();

    const skeletonRender = render(<LoadingState variant="skeleton" />);
    expect(skeletonRender.getByRole("status").getAttribute("aria-label")).toBe("Loading");
  });
});
