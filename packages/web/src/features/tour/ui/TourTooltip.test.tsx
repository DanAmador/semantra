// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TourTooltip, type TourTooltipProps } from "./TourTooltip";

afterEach(cleanup);

const props = (over: Record<string, unknown> = {}) =>
  ({
    step: { title: "Step title", content: "Step body." },
    index: 1,
    size: 7,
    isLastStep: false,
    backProps: { onClick: vi.fn() },
    primaryProps: { onClick: vi.fn() },
    skipProps: { onClick: vi.fn() },
    tooltipProps: {},
    continuous: true,
    ...over,
  }) as unknown as TourTooltipProps;

describe("TourTooltip", () => {
  it("renders title, body and step position", () => {
    render(<TourTooltip {...props()} />);
    expect(screen.getByText("Step title")).toBeTruthy();
    expect(screen.getByText("Step body.")).toBeTruthy();
    expect(screen.getByText("2 of 7")).toBeTruthy();
  });

  it("disables Next until the gate is satisfied, and always offers Skip", () => {
    render(<TourTooltip {...props({ gateSatisfied: false })} />);
    expect((screen.getByRole("button", { name: /next/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: /skip/i }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("says Finish on the last step", () => {
    render(<TourTooltip {...props({ isLastStep: true, gateSatisfied: true })} />);
    expect(
      (screen.getByRole("button", { name: /finish/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
