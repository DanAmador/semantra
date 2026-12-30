// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Whether the vault's Dataset is in the Scene yet (F9 decides the first open by it).
const vaultState = vi.hoisted(() => ({ present: true }));
vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => "imported-vault-abc",
  presentHostVaultDatasetId: () => (vaultState.present ? "imported-vault-abc" : null),
  onHostVaultReady: () => () => undefined,
  vaultReadSettled: async () => undefined,
}));
vi.mock("@/features/scene/camera/resultFraming", () => ({ claimFrameRequest: vi.fn(() => () => undefined) }));
const nodes = new Set(["imported-vault-abc:a.md", "imported-vault-abc:b.md"]);
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { graph: { hasNode: (id: string) => nodes.has(id) } } }) },
}));
// The Scene's structural events, fired by hand: the brain here is a stub.
let structural: (() => void) | null = null;
vi.mock("@/entities/brain/store/graphEventDispatcher", () => ({
  subscribeGraphEvents: (_brain: unknown, spec: { getHandlers: () => { nodeAdded?: () => void } }) => {
    structural = () => spec.getHandlers().nodeAdded?.();
    return () => {
      structural = null;
    };
  },
}));
vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  isObsidianDataset: (id: string) => id === "imported-vault-abc",
}));

import { startFollowActiveNote } from "./hostActiveNote";
import { forgetSceneOpen, markOpenedFromScene } from "./sceneOpenMemory";

import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue } from "@/shared/host/hostPort";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";

describe("following the open note (plugin spec §9, ticket 002)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    useHostActiveNoteStore.setState({ sceneId: null });
    nodes.clear();
    nodes.add("imported-vault-abc:a.md");
    nodes.add("imported-vault-abc:b.md");
    vi.clearAllMocks();
    forgetSceneOpen();
    vaultState.present = true;
  });

  it("highlights the note open at the first open and leaves the camera to the arrival frame", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:a.md");
    expect(claimFrameRequest).not.toHaveBeenCalled();
    stop();
  });

  it("highlights the open note's node and claims the shared frame for it once per later change", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("b.md");
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    expect(claimFrameRequest).toHaveBeenLastCalledWith(["imported-vault-abc:b.md"]);
    activeNote.set("missing.md");
    expect(useHostActiveNoteStore.getState().sceneId).toBeNull();
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  // F9: the arrival frames the whole vault, so only a note open before the vault came in is left to it.
  it("leaves a note opened before the vault arrived to the arrival frame, and frames the next one", async () => {
    vaultState.present = false;
    const activeNote = createHostValue<string | null>(null);
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("a.md");
    vaultState.present = true;
    structural?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:a.md");
    expect(claimFrameRequest).not.toHaveBeenCalled();
    activeNote.set("b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  it("frames the first note opened after the vault arrived, when none was open before", () => {
    const activeNote = createHostValue<string | null>(null);
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("a.md");
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:a.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    expect(claimFrameRequest).toHaveBeenLastCalledWith(["imported-vault-abc:a.md"]);
    stop();
  });

  it("highlights a note that arrives after it was opened, without framing it", async () => {
    nodes.clear();
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    expect(useHostActiveNoteStore.getState().sceneId).toBeNull();
    nodes.add("imported-vault-abc:a.md");
    structural?.();
    structural?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:a.md");
    expect(claimFrameRequest).not.toHaveBeenCalled();
    stop();
  });

  it("frames a later note that arrives after it was opened, once", async () => {
    nodes.delete("imported-vault-abc:b.md");
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("b.md");
    expect(claimFrameRequest).not.toHaveBeenCalled();
    nodes.add("imported-vault-abc:b.md");
    structural?.();
    structural?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not move the camera again when a re-read drops and brings back the note it already framed", async () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("b.md");
    nodes.delete("imported-vault-abc:b.md");
    structural?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useHostActiveNoteStore.getState().sceneId).toBeNull();
    nodes.add("imported-vault-abc:b.md");
    structural?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  it("highlights but does not frame the note an Explore or Inspector action in the Scene just opened", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    markOpenedFromScene("b.md");
    activeNote.set("b.md");
    expect(useHostActiveNoteStore.getState().sceneId).toBe("imported-vault-abc:b.md");
    expect(claimFrameRequest).not.toHaveBeenCalled();
    // The open is spent: the same note opened from the editor later is followed.
    activeNote.set("a.md");
    activeNote.set("b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(2);
    stop();
  });

  it("frames a note opened from the editor when the Scene's open was long ago", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    markOpenedFromScene("b.md");
    vi.advanceTimersByTime(10_000);
    activeNote.set("b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  it("frames a note other than the one the Scene opened", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    markOpenedFromScene("a.md");
    activeNote.set("b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });

  it("frames a note a plain click in the Scene did not open (a click only selects)", () => {
    const activeNote = createHostValue<string | null>("a.md");
    const stop = startFollowActiveNote({ ...browserHost, kind: "obsidian", activeNote });
    activeNote.set("b.md");
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
    stop();
  });
});
