// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => "imported-vault-abc",
  presentHostVaultDatasetId: () => "imported-vault-abc",
  onHostVaultReady: () => () => undefined,
  vaultReadSettled: async () => undefined,
}));
const nodes = new Set(["imported-vault-abc:a.md", "imported-vault-abc:b.md"]);
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { graph: { hasNode: (id: string) => nodes.has(id) } } }) },
}));
vi.mock("@/entities/brain/store/graphEventDispatcher", () => ({
  subscribeGraphEvents: () => () => undefined,
}));
vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  isObsidianDataset: (id: string) => id === "imported-vault-abc",
}));

import { startFollowActiveNote } from "./hostActiveNote";

import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { FRAME_SETTLE_DEBOUNCE_MS } from "@/features/scene/camera/frameNodeSetWhenReady";
import {
  __resetFrameOwnershipForTest,
  cancelActiveFrameRequest,
  claimFrameRequest,
} from "@/features/scene/camera/resultFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue } from "@/shared/host/hostPort";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

// The real shared frame slot: the follow frame is one claimant among the arrival, a query result
// and an explicit Fit, and the last claimant wins.
describe("the follow frame owns the shared frame slot (plugin spec §9)", () => {
  const dispatched: AllIntents[] = [];
  const at = { x: 0, y: 0, z: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
    __resetFrameOwnershipForTest();
    useSimulationStore.setState({
      nodeLookup: new Map([
        ["imported-vault-abc:a.md", at],
        ["imported-vault-abc:b.md", at],
        ["r1", at],
      ]) as never,
    });
    useCameraControlsStore.setState({ isUserGestureActive: false });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    dispatched.length = 0;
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
    __resetFrameOwnershipForTest();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useHostActiveNoteStore.setState({ sceneId: null });
    useInteractionHubStore.getState().registry.clear();
  });

  const start = () => {
    const activeNote = createHostValue<string | null>("a.md");
    return { activeNote, stop: startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote }) };
  };
  const settle = () => vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 2);

  it("does not take the slot at the first open: the arrival frame, claimed by the import, is left alone", () => {
    const arrival = vi.fn();
    claimFrameRequest(["r1"], arrival);
    const { stop } = start();
    settle();
    expect(arrival).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(0);
    stop();
  });

  it("frames a later change of the open note", () => {
    const { activeNote, stop } = start();
    activeNote.set("b.md");
    settle();
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ target: { ids: ["imported-vault-abc:b.md"] } });
    stop();
  });

  it("is dropped by an explicit Fit that comes before it lands", () => {
    const { activeNote, stop } = start();
    activeNote.set("b.md");
    cancelActiveFrameRequest();
    settle();
    expect(dispatched).toHaveLength(0);
    stop();
  });

  it("is replaced by a later claim, a query result, and the last claimant wins", () => {
    const { activeNote, stop } = start();
    activeNote.set("b.md");
    const result = vi.fn();
    claimFrameRequest(["r1"], result);
    settle();
    expect(dispatched).toHaveLength(0);
    expect(result).toHaveBeenCalledTimes(1);
    stop();
  });
});
