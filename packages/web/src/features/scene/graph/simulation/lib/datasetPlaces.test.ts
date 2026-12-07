import { describe, expect, it, vi } from "vitest";

import { createDatasetPlaces, datasetPlacedTargets } from "./datasetPlaces";
import { placesTasks } from "./placesTasks";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { TaskRunner } from "@/shared/lib/offThread";


/** An assembly (no place of its own) containing three placed parts, as a CAD import gives it. */
const assembly = (partsActive: boolean) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("asm", { id: "asm", label: "Crank", type: "Part group", active: true, properties: {} });
  [
    ["p1", [0, 0, 0]],
    ["p2", [0.1, 0, 0]],
    ["p3", [0, 0.3, 0]],
  ].forEach(([id, position]) => {
    brain.mutate.addNode(id as string, {
      id: id as string,
      label: id as string,
      type: "Part",
      active: partsActive,
      properties: { position },
    });
    brain.mutate.addEdge(`c-${id}`, "asm", id as string, {
      id: `c-${id}`,
      source: "asm",
      target: id as string,
      type: "contains",
      active: partsActive,
    });
  });
  return brain;
};

describe("datasetPlacedTargets: Real places come from the whole Dataset, shown or not", () => {
  it("places a folded assembly at its hidden parts' centre", () => {
    const targets = datasetPlacedTargets(assembly(false), null);
    const parts = ["p1", "p2", "p3"].map((id) => targets.get(id)!);
    const asm = targets.get("asm")!;

    expect(asm).toBeDefined();
    expect(asm.x).toBeCloseTo(parts.reduce((sum, part) => sum + part.x, 0) / 3);
    expect(asm.y).toBeCloseTo(parts.reduce((sum, part) => sum + part.y, 0) / 3);
  });

  it("gives every node the same target whether its parts are folded or open, so opening moves nothing", () => {
    const folded = datasetPlacedTargets(assembly(false), null);
    const open = datasetPlacedTargets(assembly(true), null);

    expect([...folded.keys()].sort()).toEqual([...open.keys()].sort());
    for (const [id, target] of folded) expect(open.get(id), id).toEqual(target);
  });

  it("reads the brain once per topology: a second ask returns the same targets", () => {
    const brain = assembly(true);

    expect(datasetPlacedTargets(brain, null)).toBe(datasetPlacedTargets(brain, null));
  });

  it("off the main thread: no targets until the layout lands, then they do and listeners hear it", async () => {
    // A runner that offloads, answering when the test lets it.
    let answer: (() => void) | null = null;
    const runner: TaskRunner<typeof placesTasks> = {
      offloads: () => true,
      stop: () => undefined,
      run: (task, input) =>
        new Promise((resolve) => {
          answer = () => resolve(placesTasks[task](input) as never);
        }),
    };
    const places = createDatasetPlaces(runner);
    const heard = vi.fn();
    places.onReady(heard);
    const brain = assembly(false);

    expect(places.targetsFor(brain, null).size).toBe(0);
    expect(places.version()).toBe(0);
    // Asking again while it runs starts nothing new.
    places.targetsFor(brain, null);

    answer!();
    await Promise.resolve();
    await Promise.resolve();

    expect(heard).toHaveBeenCalledTimes(1);
    expect(places.version()).toBe(1);
    expect(places.targetsFor(brain, null)).toEqual(datasetPlacedTargets(assembly(false), null));
  });
});
