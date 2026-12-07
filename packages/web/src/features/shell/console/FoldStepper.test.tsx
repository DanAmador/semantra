// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: vi.fn() }));

import { FoldStepper } from "./FoldStepper";
import { GroupingKeyWords } from "./GroupingKeyWords";
import { GroupingSwitches } from "./GroupingSwitches";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setFold, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { collapseGroup } from "@/features/interaction/lib/groupFold";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";

/**
 * The layer stepper in the Group menu (ticket semantra/supernodes/046): the C and X presses as two
 * buttons and a readout. The ring from `communityFold.test.ts`: two layers, 24 triangles then 12 pairs.
 */

const ring = (): GraphologyBrain => {
  clearPipelineCache();
  const brain = createGraphologyBrain();
  const triangles = Array.from({ length: 24 }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`));
  for (const id of triangles.flat()) brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: {} });
  let at = 0;
  const link = (a: string, b: string) => {
    brain.mutate.addEdge(`e${at}`, a, b, { id: `e${at}`, source: a, target: b, type: "calls", active: true, sourceId: "t" });
    at += 1;
  };
  for (const members of triangles) {
    for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) link(members[i]!, members[j]!);
  }
  triangles.forEach((members, c) => link(members[0]!, triangles[(c + 1) % triangles.length]![2]!));
  return brain;
};

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const fold = () => liveGroupingLine(useNamedQueryStore.getState().queries)!.producer.fold;
/** A top-layer Group of the live line, the kind a territory or a legend row carries. */
const topGroupId = (): string => {
  const { producer } = liveGroupingLine(useNamedQueryStore.getState().queries)!;
  const { hierarchy } = foldHierarchyOf(useGraphStore.getState().brain, { keys: producer.keys }, useNamedQueryStore.getState().queries);
  return [...hierarchy.groups.values()].find((group) => group.rung === hierarchy.rungs)!.id;
};
const plus = () => screen.getByRole("button", { name: "Collapse one layer" }) as HTMLButtonElement;
const minus = () => screen.getByRole("button", { name: "Expand one layer" }) as HTMLButtonElement;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: ring() });
});
afterEach(async () => {
  cleanup();
  useNamedQueryStore.getState().clear();
  await settle();
  __resetQueryHistoryForTest();
});

describe("FoldStepper", () => {
  it("renders nothing with no Grouping", () => {
    const { container } = render(<FoldStepper />);
    expect(container.innerHTML).toBe("");
  });

  it("starts at every node, with Expand off, and names its keys in the tooltips", () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    render(<FoldStepper />);
    expect(screen.getByText("All nodes")).toBeTruthy();
    expect(minus().disabled).toBe(true);
    expect(plus().disabled).toBe(false);
    expect(plus().title).toContain("(C)");
    expect(minus().title).toContain("(X)");
    expect(plus().getAttribute("aria-keyshortcuts")).toBe("C");
    expect(minus().getAttribute("aria-keyshortcuts")).toBe("X");
  });

  it("plus folds a layer up and minus opens it back, the readout and the buttons following the fold", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    render(<FoldStepper />);
    await act(async () => {
      fireEvent.click(plus());
    });
    expect(fold()).toEqual({ layer: 1 });
    expect(screen.getByText("Level 1 of 2")).toBeTruthy();
    expect(minus().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(plus());
    });
    expect(fold()).toEqual({ layer: 2 });
    expect(screen.getByText("Level 2 of 2")).toBeTruthy();
    expect(plus().disabled).toBe(true);
    await act(async () => {
      fireEvent.click(minus());
    });
    expect(fold()).toEqual({ layer: 1 });
    expect(screen.getByText("Level 1 of 2")).toBeTruthy();
  });

  it("each click is one undo step", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await settle();
    render(<FoldStepper />);
    await act(async () => {
      fireEvent.click(plus());
    });
    await settle();
    await act(async () => {
      fireEvent.click(plus());
    });
    await settle();
    await act(async () => {
      await undo();
    });
    expect(fold()).toEqual({ layer: 1 });
    expect(screen.getByText("Level 1 of 2")).toBeTruthy();
  });
});

// Review fix (should-fix 3): a Group shut or opened on its own is one more step, and the label says so.
describe("FoldStepper with a Group folded or opened on its own", () => {
  it("at every node, a Group shut by itself enables minus, says so, and minus opens it", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    render(<FoldStepper />);
    await act(async () => {
      collapseGroup(line.id, topGroupId());
    });
    expect(screen.getByText("Level 0 of 2 \u00b7 1 Group folded")).toBeTruthy();
    expect(minus().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(minus());
    });
    expect(fold()).toBeUndefined();
    expect(screen.getByText("All nodes")).toBeTruthy();
    expect(minus().disabled).toBe(true);
  });

  it("at the top layer, a Group opened by itself enables plus, says so, and plus folds it back", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const id = topGroupId();
    render(<FoldStepper />);
    await act(async () => {
      fireEvent.click(plus());
      fireEvent.click(plus());
    });
    await act(async () => {
      setFold(liveGroupingLine(useNamedQueryStore.getState().queries)!.id, { layer: 2, open: [id] });
    });
    expect(fold()).toEqual({ layer: 2, open: [id] });
    expect(screen.getByText("Level 2 of 2 \u00b7 1 Group opened")).toBeTruthy();
    expect(plus().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(plus());
    });
    expect(fold()).toEqual({ layer: 2 });
    expect(plus().disabled).toBe(true);
  });
});

describe("the Group menu's switches", () => {
  it("put the stepper beside Arrange and Outline, in that order", () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    render(
      <div data-testid="row">
        <GroupingSwitches line={line} />
      </div>
    );
    const row = screen.getByTestId("row");
    const order = [...row.querySelectorAll("button, [role=group]")].map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(order.slice(0, 3)).toEqual(["Arrange", "Outline", "Layer"]);
  });
});

describe("the Group menu on a phone (ticket semantra/scene-ux/092)", () => {
  const has = (el: HTMLElement, ...classes: string[]) => classes.forEach((c) => expect(el.className).toContain(c));

  it("gives the stepper, Arrange and Outline a 40px touch floor, and keeps desktop at 28px", () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const { rerender } = render(<GroupingSwitches line={line} variant="phone" />);
    has(plus(), "h-[40px]", "w-[40px]");
    has(minus(), "h-[40px]", "w-[40px]");
    has(screen.getByRole("button", { name: "Arrange" }), "h-[40px]");
    has(screen.getByRole("button", { name: "Outline" }), "h-[40px]");
    rerender(<GroupingSwitches line={line} />);
    has(plus(), "h-7", "w-7");
    has(screen.getByRole("button", { name: "Arrange" }), "h-7");
    expect(plus().className).not.toContain("h-[40px]");
  });

  it("gives the key chips, the + then chip and the remove cross a 44px floor on a phone only", () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }, { kind: "algorithm", algorithm: "louvain" }] });
    const { rerender } = render(<GroupingKeyWords line={line} variant="phone" />);
    const chips = () => screen.getAllByRole("button");
    for (const chip of chips()) has(chip, "h-[44px]");
    has(screen.getByRole("button", { name: /^Remove the key/ }), "w-[44px]");
    rerender(<GroupingKeyWords line={line} />);
    for (const chip of chips().filter((c) => !/^Remove/.test(c.getAttribute("aria-label") ?? ""))) has(chip, "h-7");
    has(screen.getByRole("button", { name: /^Remove the key/ }), "h-6", "w-6");
  });
});
