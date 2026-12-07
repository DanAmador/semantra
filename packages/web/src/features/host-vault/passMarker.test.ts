import { MARKER_BEAT_MS } from "@semantra/core";
import { describe, expect, it, vi } from "vitest";

import { createPassMarker } from "./passMarker";

import type { HostVectorClaim, HostVectorIndex } from "@/shared/host/hostPort";

/** A store that only keeps a marker; the rest of the port is not touched. */
const markerStore = (claim: HostVectorClaim = { status: "claimed" }) => {
  const store = {
    claim: vi.fn(async () => claim),
    beat: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  };
  return { store, port: store as unknown as HostVectorIndex };
};

describe("the marker a pass keeps (ticket 031)", () => {
  it("makes no marker until there is embedding work, so a pass that never starts leaves no .semantra/ behind", async () => {
    const { store, port } = markerStore();
    const marker = createPassMarker(port, () => 0);
    marker.progress(0, 10);
    await marker.release();
    expect(store.claim).not.toHaveBeenCalled();
    expect(store.release).not.toHaveBeenCalled();
  });

  it("claims on the first work and beats with the progress, then at most once every five seconds", async () => {
    const { store, port } = markerStore();
    let now = 1_000;
    const marker = createPassMarker(port, () => now);
    marker.progress(2, 10);
    marker.work();
    await vi.waitFor(() => expect(store.beat).toHaveBeenCalledWith(2, 10));
    expect(store.claim).toHaveBeenCalledTimes(1);

    marker.progress(5, 10);
    now += MARKER_BEAT_MS - 1;
    marker.work();
    marker.work();
    await Promise.resolve();
    expect(store.beat).toHaveBeenCalledTimes(1);

    now += 1;
    marker.work();
    await vi.waitFor(() => expect(store.beat).toHaveBeenCalledTimes(2));
    expect(store.beat).toHaveBeenLastCalledWith(5, 10);
    expect(store.claim).toHaveBeenCalledTimes(1);
  });

  it("removes the marker it made on release, once", async () => {
    const { store, port } = markerStore();
    const marker = createPassMarker(port, () => 0);
    marker.work();
    await vi.waitFor(() => expect(store.beat).toHaveBeenCalled());
    await marker.release();
    await marker.release();
    expect(store.release).toHaveBeenCalledTimes(1);
    marker.work();
    await Promise.resolve();
    expect(store.claim).toHaveBeenCalledTimes(1);
  });

  it("tells onBusy when the first claim finds another writer's marker, so the pass can stop, and removes nothing of theirs", async () => {
    const { store, port } = markerStore({ status: "busy", marker: null });
    const onBusy = vi.fn();
    const marker = createPassMarker(port, () => 0, onBusy);
    marker.work();
    await vi.waitFor(() => expect(onBusy).toHaveBeenCalledOnce());
    expect(store.beat).not.toHaveBeenCalled();
    await marker.release();
    expect(store.release).not.toHaveBeenCalled();
  });

  it("does not ask onBusy after the pass ended, and does not ask when it holds the marker", async () => {
    const mine = markerStore();
    const wasBusy = vi.fn();
    const own = createPassMarker(mine.port, () => 0, wasBusy);
    own.work();
    await vi.waitFor(() => expect(mine.store.beat).toHaveBeenCalled());
    expect(wasBusy).not.toHaveBeenCalled();

    const theirs = markerStore({ status: "busy", marker: null });
    const late = vi.fn();
    const ended = createPassMarker(theirs.port, () => 0, late);
    const released = ended.release();
    ended.work();
    await released;
    expect(theirs.store.claim).not.toHaveBeenCalled();
    expect(late).not.toHaveBeenCalled();
  });

  it("goes on asking at its next beat when nothing stopped the pass", async () => {
    const { store, port } = markerStore({ status: "busy", marker: null });
    let now = 0;
    const marker = createPassMarker(port, () => now);
    marker.work();
    await vi.waitFor(() => expect(store.claim).toHaveBeenCalledTimes(1));
    expect(store.beat).not.toHaveBeenCalled();
    now += MARKER_BEAT_MS;
    marker.work();
    await vi.waitFor(() => expect(store.claim).toHaveBeenCalledTimes(2));
    await marker.release();
    expect(store.release).not.toHaveBeenCalled();
  });

  it("never throws into the pass when the disk refuses", async () => {
    const { store, port } = markerStore();
    store.claim.mockRejectedValue(new Error("EACCES"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const marker = createPassMarker(port, () => 0);
    marker.work();
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    await expect(marker.release()).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });
});
