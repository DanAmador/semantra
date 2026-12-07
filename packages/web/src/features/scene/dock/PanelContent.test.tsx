// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PanelContent } from "./PanelContent";
import { panelElementId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";

import { BasePanel } from "@/features/scene/panels/shared";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

const definition = (Body: PanelDefinition["Component"]): PanelDefinition => ({
  id: "graph-changes",
  label: "Graph Changes",
  side: "right",
  Component: Body,
});

const Throws = (): never => {
  throw new Error("boom");
};

const Uncontrolled = () => (
  <Popover>
    <PopoverTrigger>Open</PopoverTrigger>
    <PopoverContent>Popover body</PopoverContent>
  </Popover>
);

const WithPopover = () => (
  <Popover open>
    <PopoverTrigger>Open</PopoverTrigger>
    <PopoverContent>Popover body</PopoverContent>
  </Popover>
);

afterEach(cleanup);

describe("PanelContent", () => {
  it("renders the Panel in a labelled section with its element id", () => {
    const { container } = render(<PanelContent panel={definition(WithPopover)} />);
    const section = container.querySelector('[data-semantra-panel="graph-changes"]');
    expect(section?.tagName).toBe("SECTION");
    expect(section?.getAttribute("aria-label")).toBe("Graph Changes Panel");
    expect(section?.id).toBe(panelElementId("graph-changes"));
  });

  it("pads and scrolls in the frame, and a Panel through BasePanel adds no second padding or scroller", () => {
    const Plain = () => (
      <BasePanel>
        <p>Plain</p>
      </BasePanel>
    );
    const { container } = render(<PanelContent panel={definition(Plain)} />);
    const section = container.querySelector("section") as HTMLElement;
    expect(section.dataset.panelFrame).toBe("padded");
    expect(section.className).toContain("overflow-auto");
    expect(section.className).toContain("px-2.5");
    expect(section.querySelectorAll("[data-radix-scroll-area-viewport], .overflow-auto, .overflow-y-auto")).toHaveLength(0);
  });

  it("a Panel that opts out through BasePanel is not padded or scrolled by the frame", () => {
    const Own = () => (
      <BasePanel noPadding disableScrollArea>
        <p>Own</p>
      </BasePanel>
    );
    const { container } = render(<PanelContent panel={definition(Own)} />);
    const section = container.querySelector("section") as HTMLElement;
    expect(section.dataset.panelFrame).toBe("bare");
    expect(section.className).not.toContain("overflow-auto");
    expect(section.className).not.toContain("px-2.5");
  });

  it("shows a crashed Panel as a message with Try again, and remounts it on press", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let broken = true;
    const Flaky = () => {
      const [count] = useState(0);
      if (broken) throw new Error("boom");
      return <p>Recovered {count}</p>;
    };
    render(<PanelContent panel={definition(Flaky)} />);
    expect(screen.getByText("The Graph Changes Panel stopped working.")).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Recovered 0")).toBeTruthy();
    consoleError.mockRestore();
  });

  it("names the crashed Panel and shows the error message in a collapsed detail", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = render(<PanelContent panel={definition(Throws)} />);
    expect(screen.getByText(/Graph Changes Panel stopped working/)).toBeTruthy();
    expect(screen.getByText("boom")).toBeTruthy();
    expect(container.querySelector("details")?.open).toBe(false);
    consoleError.mockRestore();
  });

  it("keeps the section standing around a crash", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = render(<PanelContent panel={definition(Throws)} />);
    expect(container.querySelector('[data-semantra-panel="graph-changes"] [role="alert"]')).not.toBeNull();
    consoleError.mockRestore();
  });
});
