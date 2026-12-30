// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const { __resetQueryHistoryForTest, undo } = await import(
  "@/features/interaction/state/queryHistoryStore"
);
const { useNamedQueryStore } = await import(
  "@/entities/query/store/namedQueryStore"
);
const { useSinkSelectionStore } = await import(
  "@/features/interaction/state/sinkSelectionStore"
);
const { addSemanticSinkAt, SEMANTIC_SINK_SPEC_ID } = await import(
  "@/features/scene/ui/semanticSinkInteractions"
);
const { SemanticSinkEditor } = await import(
  "@/features/scene/ui/SemanticSinkEditor"
);
const { browserHost } = await import("@/shared/host/browserHost");
const { setHost } = await import("@/shared/host/currentHost");
const { useSimulationConfigStore } = await import("@/shared/store");

const initialConfigState = useSimulationConfigStore.getState();
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const seedSink = (queryText = "memory") => {
  const sink = addSemanticSinkAt({ x: 10, y: 20, z: 0 }, { openEditor: false });
  // Sync the force spec so SemanticSinkEditor finds the sink snapshot.
  useSimulationConfigStore.setState({
    forceSpecs: [
      {
        id: SEMANTIC_SINK_SPEC_ID,
        type: "custom/semanticSinks",
        enabled: true,
        params: {
          sinks: [
            {
              id: sink.id,
              queryText,
              position: sink.position,
              threshold01: 0.35,
              color: sink.color,
              shell: { radius01: 0.25 },
            },
          ],
        },
      },
    ],
  });
  return sink;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  useSinkSelectionStore.setState({ selectedSink: null, isEditing: false });
  useSimulationConfigStore.setState({
    forceSpecs: initialConfigState.forceSpecs,
    forceSpecsEpoch: initialConfigState.forceSpecsEpoch,
  });
});

afterEach(() => {
  cleanup();
  __resetQueryHistoryForTest();
  useNamedQueryStore.getState().clear();
  useSimulationConfigStore.setState({
    forceSpecs: initialConfigState.forceSpecs,
    forceSpecsEpoch: initialConfigState.forceSpecsEpoch,
  });
});

describe("SemanticSinkEditor", () => {
  it("shows plain-word sliders How close and Size and takes sink words from sinkNames", () => {
    const restoreHost = setHost({ ...browserHost, preferredLayout: "thin" });
    try {
      const sink = seedSink("philosophy");
      render(<SemanticSinkEditor targetId={sink.id} onClose={vi.fn()} />);

      expect(screen.getByText("Topic magnet")).toBeTruthy();
      expect(screen.getByRole("slider", { name: "How close" })).toBeTruthy();
      expect(screen.getByRole("slider", { name: "Size" })).toBeTruthy();
      expect(screen.queryByText("Threshold")).toBeNull();
      expect(screen.queryByText("Radius")).toBeNull();
      expect(screen.queryByText(/Influence/i)).toBeNull();
      expect(screen.queryByText(/materialized/i)).toBeNull();
    } finally {
      restoreHost();
    }
  });

  it("Remove takes the magnet away and one undo brings it back", async () => {
    await settle();
    const sink = seedSink("design");
    await settle();
    expect(useNamedQueryStore.getState().queries).toHaveLength(1);

    const onClose = vi.fn();
    render(<SemanticSinkEditor targetId={sink.id} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await settle();

    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
    expect(useSinkSelectionStore.getState().selectedSink).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);

    const undone = await undo();
    expect(undone).toBe(true);
    const restored = useNamedQueryStore.getState().queries;
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      id: sink.id,
      action: "attract",
      producer: { kind: "sink" },
    });
  });
});
