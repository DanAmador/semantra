// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { StatusIconButton } from "./StatusIconButton";

afterEach(cleanup);

// Repo convention: @testing-library/user-event is not a dependency of
// packages/web (see KindLegend.test.tsx), so
// hover is simulated via fireEvent.pointerMove, the same event Radix
// Tooltip's Trigger listens on to open (see @radix-ui/react-tooltip Trigger
// onPointerMove, gated on pointerType !== "touch").
const hover = (element: Element) => {
  fireEvent.pointerMove(element, { pointerType: "mouse" });
};

describe("StatusIconButton tooltip + accent contract (audit M1/M2)", () => {
  it("renders a tooltip from the tooltip prop on hover", async () => {
    render(
      <StatusIconButton aria-label="Edge labels on hover: off" tooltip="Edge labels on hover">
        x
      </StatusIconButton>,
    );
    hover(screen.getByLabelText("Edge labels on hover: off"));
    // Radix TooltipContent renders both the visible popup and a visually-hidden
    // accessible-description mirror with the same text, so more than one node
    // can match, assert the tooltip rendered at all, not a single match.
    const matches = await screen.findAllByText("Edge labels on hover");
    expect(matches.length).toBeGreaterThan(0);
  });

  // Ticket semantra/scene-ux/100: the pause button is 26px drawn; a phone gets a 40px hit area, spelled in px.
  it("has a 40px hit area on a phone and keeps its desktop box", () => {
    render(<StatusIconButton aria-label="t">x</StatusIconButton>);
    const { className } = screen.getByLabelText("t");
    expect(className).toContain("max-sm:before:h-[40px]");
    expect(className).toContain("max-sm:before:w-[40px]");
    expect(className).toContain("h-8 w-8");
  });

  it("defaults the active accent to violet", () => {
    render(
      <StatusIconButton aria-label="t" active>
        x
      </StatusIconButton>,
    );
    expect(screen.getByLabelText("t").className).toContain("bg-violet-500");
  });
});
