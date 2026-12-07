import { describe, expect, it, vi } from "vitest";

const stops = vi.hoisted(() => ({ grouping: vi.fn(), places: vi.fn(), read: vi.fn(), fileText: vi.fn() }));
vi.mock("@/features/scene/derivation/groupings/groupingAlgorithmRunner", () => ({ groupingAlgorithmRunner: { stop: stops.grouping } }));
vi.mock("@/features/scene/graph/simulation/lib/placesRunner", () => ({ placesRunner: { stop: stops.places } }));
vi.mock("@/entities/query/lib/importedConnector/readRunner", () => ({ readRunner: { stop: stops.read } }));
vi.mock("@/features/workspace-pages/dataset/fileTextRunner", () => ({ stopFileTextRunner: stops.fileText }));

import { stopTaskRunners } from "./stopTaskRunners";

import { browserHost } from "@/shared/host/browserHost";

// F23: the app's Workers end with the view, so a closed view or a disabled plugin keeps none alive.
describe("stopTaskRunners", () => {
  it("starts nothing, and ends every Worker the app's task runners started when the app leaves the host", () => {
    const stop = stopTaskRunners({ ...browserHost, kind: "obsidian" });
    expect(Object.values(stops).every((fn) => fn.mock.calls.length === 0)).toBe(true);
    stop();
    for (const fn of Object.values(stops)) expect(fn).toHaveBeenCalledOnce();
  });
});
