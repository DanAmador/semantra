// @vitest-environment jsdom
//
// Deliberately does NOT mock `resultFraming.ts` (the shared framing-owner
// slot) or `useAutoFrameOnResult` — fix round 1's finding 4 is specifically
// an INTERACTION between `goToBlock`'s own re-enable loop and the per-commit
// hook's real subscription to `queryResultRegistry`, which mocking either
// seam would hide (exactly how the review found this bug in the first
// place). `setStructuralEnabled`/`retryNamedQuery` ARE stubbed — a different,
// orthogonal seam (spawnSubgraph/brain mechanics, irrelevant to the framing
// bug) — but the stub still performs the ONE real side effect that matters
// here: registering a real producer-result record on the real
// `queryResultRegistry`, exactly like `syncRemoteQueryResult` does in
// production.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let nodeIdsById: Record<string, string[]> = {};
const enableCalls: string[] = [];

vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: async (id: string, enabled: boolean) => {
    const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
    const store = useNamedQueryStore.getState();
    const query = store.queries.find((q) => q.id === id);
    if (!query) return;
    store.setEnabled(id, enabled);
    if (!enabled) return;
    enableCalls.push(id);
    const { queryResultRegistry } = await import("@/entities/query/lib/queryResultRegistryStore");
    const { resultIdForNamedQuery } = await import("@/entities/query/model/namedQuery");
    queryResultRegistry.register({
      kind: "materialization",
      resultId: resultIdForNamedQuery(query),
      sourceId: "s",
      materializationId: query.id,
      nodeIds: new Set(nodeIdsById[id] ?? []),
      provenance: { producerKind: "remote", sourceId: "s" },
    });
  },
}));
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({
  retryNamedQuery: async () => {},
}));

const { goToBlock } = await import("@/features/scene/sequence/sequencePlayer");
const { useAutoFrameOnResult } = await import(
  "@/features/scene/query-explorer/useAutoFrameOnResult"
);
const { queryResultRegistry } = await import("@/entities/query/lib/queryResultRegistryStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useInteractionHubStore } = await import("@/features/interaction/state/interactionHubStore");
const { useSimulationStore } = await import("@/features/scene/graph/simulation/state");
const { useCameraControlsStore } = await import("@/shared/store/cameraControlsStore");
const { useSimulationConfigStore } = await import("@/shared/store/simulationConfigStore");
const { FRAME_SETTLE_DEBOUNCE_MS } = await import("@/features/scene/camera/frameNodeSetWhenReady");

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import type { AllIntents } from "@/features/interaction/intents";

const remoteQuery = (id: string, handle: string): NamedQuery =>
  ({
    id,
    handle,
    enabled: false,
    producer: {
      kind: "remote",
      plan: { sourceId: "s" },
    } as NamedQuery["producer"],
  }) as NamedQuery;

const sequence: QuerySequence = {
  id: "s1",
  title: "Arc",
  blocks: [{ id: "b0", enables: ["a", "b"] }],
};

describe("goToBlock + useAutoFrameOnResult, end to end (fix round 1, finding 4)", () => {
  const dispatched: AllIntents[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    enableCalls.length = 0;
    dispatched.length = 0;
    nodeIdsById = { qa: ["n1"], qb: ["n2"] };

    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().upsert(remoteQuery("qa", "a"));
    useNamedQueryStore.getState().upsert(remoteQuery("qb", "b"));
    // Pre-existing cached payloads so `enableHandle` respawns (calls our
    // stubbed `setStructuralEnabled`) instead of retrying a fresh fetch.
    useNamedQueryStore.setState({
      status: {
        a: { materializations: [{ sourceId: "s", payload: { nodes: [] } as never }] },
        b: { materializations: [{ sourceId: "s", payload: { nodes: [] } as never }] },
      },
    });

    useSimulationStore.setState({
      nodeLookup: new Map([
        ["n1", { id: "n1", label: "n1", x: 0, y: 0, z: 0 }],
        ["n2", { id: "n2", label: "n2", x: 0, y: 0, z: 0 }],
      ]),
    });
    useCameraControlsStore.setState({ cameraControlsActive: false });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });

    useInteractionHubStore.getState().registry.clear();
    useInteractionHubStore.getState().registerHandler("probe", {
      canHandle: () => true,
      handle: (intent) => {
        dispatched.push(intent);
        return false;
      },
    });
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    queryResultRegistry.clear();
    useInteractionHubStore.getState().registry.clear();
  });

  it("frames the block's own union exactly once — the per-commit hook does not also fire a competing partial frame", async () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    await goToBlock(sequence, 0);

    // Both queries actually got enabled during the reconcile (sanity: the
    // interaction this test is about actually happened).
    expect(enableCalls.sort()).toEqual(["qa", "qb"]);

    // The block's own frame request is claimed synchronously near the end of
    // `goToBlock` (before it resolves) and, with positions already seeded and
    // the sim quiet, settles after `FRAME_SETTLE_DEBOUNCE_MS`. Checking
    // shortly AFTER that — but well BEFORE the per-commit hook's own 200ms
    // debounce + its own settle window (~450ms total) could fire a SECOND,
    // competing claim — is what actually distinguishes "the block's frame
    // landed undisturbed" from "a later per-commit claim cancelled it and
    // rescheduled its own": without the finding-4 guard, the commit hook's
    // belated claim cancels the block's still-pending settle before it fires,
    // so this checkpoint would see ZERO dispatches, not one.
    await vi.advanceTimersByTimeAsync(FRAME_SETTLE_DEBOUNCE_MS + 10);
    expect(dispatched).toHaveLength(1);
    expect(new Set((dispatched[0] as { target: { ids: string[] } }).target.ids)).toEqual(
      new Set(["n1", "n2"])
    );

    // And nothing further fires later, once the per-commit hook's own debounce
    // window has also fully elapsed.
    await vi.advanceTimersByTimeAsync(300 + FRAME_SETTLE_DEBOUNCE_MS);
    expect(dispatched).toHaveLength(1);
    unmount();
  });
});
