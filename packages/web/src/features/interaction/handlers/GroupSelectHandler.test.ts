import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GroupSelectHandler } from "./GroupSelectHandler";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { AllIntents } from "@/features/interaction/intents";
import type { SelectableGroup } from "@/features/interaction/lib/selectGroup";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionPartsStore } from "@/features/interaction/state/selectionParts";

type Brain = ReturnType<typeof createGraphologyBrain>;

const graph = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  brain.mutate.addNode("gone", { id: "gone", label: "gone", type: "Part", active: false });
  return brain;
};

const click = (modifiers: Partial<{ shift: boolean; ctrl: boolean; meta: boolean }> = {}, source: "pointer" | "keyboard" = "pointer") =>
  ({
    type: "clear",
    target: { type: "canvas", id: null },
    source,
    pointer: { id: 1, source: "mouse" },
    timestamp: 0,
    modifiers: { shift: false, ctrl: false, alt: false, meta: false, ...modifiers },
  }) as AllIntents;

const selected = () => [...getSelectedNodeIds()].sort();

let brain: Brain;
let pointed: SelectableGroup | null;
const handler = () =>
  new GroupSelectHandler({ pointedGroup: () => pointed, getBrain: () => brain });

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  brain = graph();
  useGraphStore.setState({ brain });
  pointed = { name: "Frame", memberIds: ["a", "b", "gone"] };
});
afterEach(() => clearSelection("all"));

describe("a click inside a Group's territory", () => {
  it("selects the Group's members on screen, as one part named for it", () => {
    selectNode("x", "replace");
    expect(handler().canHandle(click())).toBe(true);
    expect(handler().handle(click())).toBe(true);
    expect(selected()).toEqual(["a", "b"]);
    expect(useSelectionPartsStore.getState().parts).toEqual([{ kind: "group", label: "Frame", nodeIds: ["a", "b"] }]);
  });

  it("lets go on a second click, by leaving the click to clear the selection", () => {
    handler().handle(click());
    expect(handler().handle(click())).toBe(false);
  });

  it("with Shift, Ctrl or ⌘ adds the Group as the next part, and takes it back the next time", () => {
    selectNode("x", "replace");
    handler().handle(click({ shift: true }));
    expect(selected()).toEqual(["a", "b", "x"]);
    expect(useSelectionPartsStore.getState().parts.map((part) => part.label ?? part.nodeIds.join())).toEqual(["x", "Frame"]);
    handler().handle(click({ meta: true }));
    expect(selected()).toEqual(["x"]);
  });

  it("is not claimed outside a territory, nor from the keyboard (Escape)", () => {
    expect(handler().canHandle(click({}, "keyboard"))).toBe(false);
    pointed = null;
    expect(handler().canHandle(click())).toBe(false);
  });
});
