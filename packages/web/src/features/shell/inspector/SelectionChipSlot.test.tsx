// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const inspected = vi.hoisted(() => ({ nodes: [] as { id: string; attributes: Record<string, unknown>; edges: unknown[] }[] }));
vi.mock("@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails", () => ({
  useInspectedNodeDetails: () => ({ selectedNodes: inspected.nodes, activeNode: inspected.nodes[0] ?? null }),
}));
vi.mock("./SelectionChip", () => ({
  SelectionChip: ({ node, selectedCount }: { node: { id: string }; selectedCount: number }) => (
    <div data-testid="chip">
      {node.id}:{selectedCount}
    </div>
  ),
}));

import { PhoneSelectionChip } from "./PhoneSelectionChip";
import { SelectionChipSlot } from "./SelectionChipSlot";

import { useDockStore } from "@/features/scene/dock/dockStore";
import { FULL_FIT, SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

const ada = { id: "ada", attributes: { id: "ada" }, edges: [] };

describe("SelectionChipSlot", () => {
  beforeEach(() => {
    inspected.nodes = [];
    useDockStore.setState({ openPanelIds: [], visiblePanelIds: [] });
  });
  afterEach(() => {
    cleanup();
    inspected.nodes = [];
    useDockStore.setState({ openPanelIds: [], visiblePanelIds: [] });
  });

  it("shows the chip for a selected node while the Inspector is not visible", () => {
    inspected.nodes = [ada];
    render(<SelectionChipSlot />);
    expect(screen.getByTestId("chip").textContent).toBe("ada:1");
  });

  it("shows nothing while the Inspector is visible", () => {
    inspected.nodes = [ada];
    const { container } = render(<SelectionChipSlot />);
    act(() => useDockStore.setState({ openPanelIds: ["node-details"], visiblePanelIds: ["node-details"] }));
    expect(screen.queryByTestId("chip")).toBeNull();
    expect(container.firstChild).toBeNull();
  });

  it("shows nothing with no selection", () => {
    const { container } = render(<SelectionChipSlot />);
    expect(container.firstChild).toBeNull();
  });

  it("is in the top right only in a Scene 48 rem wide: below that the band's chip shows it instead", () => {
    inspected.nodes = [ada];
    const { container } = render(
      <SceneFitProvider value={fitForWidth(40)}>
        <SelectionChipSlot />
      </SceneFitProvider>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows the chip in a Scene of 48 rem and wider, with no viewport class", () => {
    inspected.nodes = [ada];
    const { container } = render(
      <SceneFitProvider value={FULL_FIT}>
        <SelectionChipSlot />
      </SceneFitProvider>,
    );
    expect(screen.getByTestId("chip").textContent).toBe("ada:1");
    expect((container.firstChild as HTMLElement).className).not.toContain("max-md:hidden");
  });

  it("shows the band's chip in a Scene under 48 rem, and nothing in a wider one", () => {
    inspected.nodes = [ada];
    const narrow = render(
      <SceneFitProvider value={fitForWidth(40)}>
        <PhoneSelectionChip />
      </SceneFitProvider>,
    );
    expect(screen.getByTestId("chip").textContent).toBe("ada:1");
    expect((narrow.container.firstChild as HTMLElement).className).not.toContain("md:hidden");
    cleanup();

    const { container } = render(
      <SceneFitProvider value={FULL_FIT}>
        <PhoneSelectionChip />
      </SceneFitProvider>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("is as tall as the chip, not stretched down the zone's chrome wrapper (self-start)", () => {
    inspected.nodes = [ada];
    const { container } = render(<SelectionChipSlot />);
    const tokens = (container.firstChild as HTMLElement).className.split(/\s+/);
    expect(tokens).toContain("self-start");
    // It catches pointer events itself; the zone around it stays click-through.
    expect(tokens).toContain("pointer-events-auto");
  });
});
