import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const goToBlock = vi.hoisted(() =>
  vi.fn(async (_s: unknown, index: number, _o?: unknown) => ({ index, superseded: false, missingHandles: [], failedHandles: [] })),
);
vi.mock("@/features/scene/sequence/sequencePlayer", () => ({ goToBlock }));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({
  scheduleBlockStatsCapture: vi.fn(),
  captureBlockStatsNow: vi.fn(),
}));
const reduced = vi.hoisted(() => ({ value: false }));
vi.mock("@/shared/lib/motion", () => ({ prefersReducedMotion: () => reduced.value }));

const { PLAYBACK_INTERVAL_MS, startPlayback, stopPlayback, usePlaybackStore } = await import("./timelinePlayback");
const { visitBlock } = await import("./visitBlock");

const playing = () => usePlaybackStore.getState().playing;
const current = () => useSequenceStore.getState().currentBlockIndex;
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("Play", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    goToBlock.mockClear();
    reduced.value = false;
    useSequenceStore.getState().clear();
    for (const id of ["a", "b", "c"]) useSequenceStore.getState().appendBlock({ id, enables: [], label: id });
    usePlaybackStore.setState({ speed: "normal" });
  });
  afterEach(() => {
    stopPlayback();
    vi.useRealTimers();
  });

  it("steps on the timer and stops at the last step", async () => {
    startPlayback();
    await tick(0);
    expect(current()).toBe(0);
    expect(playing()).toBe(true);
    await tick(PLAYBACK_INTERVAL_MS.normal);
    expect(current()).toBe(1);
    await tick(PLAYBACK_INTERVAL_MS.normal);
    expect(current()).toBe(2);
    expect(playing()).toBe(false);
    await tick(PLAYBACK_INTERVAL_MS.normal * 3);
    expect(goToBlock).toHaveBeenCalledTimes(3);
  });

  it("uses the chosen speed", async () => {
    usePlaybackStore.setState({ speed: "fast" });
    startPlayback();
    await tick(0);
    await tick(PLAYBACK_INTERVAL_MS.fast);
    expect(current()).toBe(1);
  });

  it("stops on a step by hand", async () => {
    startPlayback();
    await tick(0);
    void visitBlock(useSequenceStore.getState().sequences[0]!, 2);
    expect(playing()).toBe(false);
    await tick(PLAYBACK_INTERVAL_MS.normal * 3);
    expect(goToBlock).toHaveBeenCalledTimes(2);
  });

  it("stops on Pause (what Escape in the Panel calls)", async () => {
    startPlayback();
    await tick(0);
    stopPlayback();
    await tick(PLAYBACK_INTERVAL_MS.normal * 3);
    expect(current()).toBe(0);
  });

  it("stops on a capture", async () => {
    startPlayback();
    await tick(0);
    useSequenceStore.getState().appendBlock({ id: "d", enables: [] });
    expect(playing()).toBe(false);
  });

  it("stops on an edit", async () => {
    startPlayback();
    await tick(0);
    useSequenceStore.getState().setBlockLabel("b", "Renamed");
    expect(playing()).toBe(false);
  });

  it("flies the camera, and under reduced motion steps without a flight", async () => {
    startPlayback();
    await tick(0);
    expect(goToBlock.mock.calls[0]![2]).toEqual({ flight: true });
    stopPlayback();
    reduced.value = true;
    startPlayback();
    await tick(0);
    expect(goToBlock.mock.calls.at(-1)![2]).toEqual({ flight: false });
  });
});
