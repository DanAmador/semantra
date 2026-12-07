// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { useTourStore } from "./tourStore";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";

describe("tourStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useTourStore.setState({
      status: "idle",
      activeSequenceId: undefined,
      stepIndex: 0,
      gateLatched: false,
      baseline: { structural: 0, disabled: 0, settled: false },
      completedTourIds: [],
    });
  });

  it("starts a tour at step 0", () => {
    useTourStore.getState().start("seq-1");
    expect(useTourStore.getState().status).toBe("running");
    expect(useTourStore.getState().stepIndex).toBe(0);
  });

  it("resets the latch on every step change so each gate is earned", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().setLatched(true);
    useTourStore.getState().advance();
    expect(useTourStore.getState().stepIndex).toBe(1);
    expect(useTourStore.getState().gateLatched).toBe(false);
  });

  it("does NOT reset the latch when nothing has changed the step (guards against an accidental blanket reset)", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().setLatched(true);
    expect(useTourStore.getState().gateLatched).toBe(true);
    expect(useTourStore.getState().stepIndex).toBe(0);
  });

  it("resets the latch on back() too, not just advance()", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().advance();
    useTourStore.getState().setLatched(true);
    useTourStore.getState().back();
    expect(useTourStore.getState().stepIndex).toBe(0);
    expect(useTourStore.getState().gateLatched).toBe(false);
  });

  it("resets the baseline (not only the latch) on every step change", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().setBaseline({ structural: 3, disabled: 2, settled: true });
    useTourStore.getState().advance();
    expect(useTourStore.getState().baseline).toEqual({
      structural: 0,
      disabled: 0,
      settled: false,
    });
  });

  it("records completion so the invitation does not return", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().finish();
    expect(useTourStore.getState().status).toBe("idle");
    expect(useTourStore.getState().completedTourIds).toContain("seq-1");
  });

  it("skip also records completion", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().skip();
    expect(useTourStore.getState().completedTourIds).toContain("seq-1");
  });

  it("does not duplicate a tour id if it is completed more than once", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().finish();
    useTourStore.getState().start("seq-1");
    useTourStore.getState().finish();
    const ids = useTourStore.getState().completedTourIds.filter((id) => id === "seq-1");
    expect(ids).toHaveLength(1);
  });

  it("finishing also clears the latch and baseline for the next tour", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().setLatched(true);
    useTourStore.getState().setBaseline({ structural: 5, disabled: 1, settled: true });
    useTourStore.getState().finish();
    expect(useTourStore.getState().gateLatched).toBe(false);
    expect(useTourStore.getState().baseline).toEqual({
      structural: 0,
      disabled: 0,
      settled: false,
    });
  });

  // A document change is not a completion. The runner ends a tour whose beats
  // vanished (a deleted block, a workspace restore); recording that as taken
  // would retire an invitation the visitor never accepted.
  it("abandon ends the tour WITHOUT recording it as taken", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().abandon();
    expect(useTourStore.getState().status).toBe("idle");
    expect(useTourStore.getState().completedTourIds).not.toContain("seq-1");
    expect(useTourStore.getState().completedTourIds).toEqual([]);
  });

  it("abandon still clears the step, latch, baseline and reconciling flag", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().advance();
    useTourStore.getState().setLatched(true);
    useTourStore.getState().setBaseline({ structural: 4, disabled: 2, settled: true });
    useTourStore.getState().setReconciling(true);

    useTourStore.getState().abandon();

    expect(useTourStore.getState().stepIndex).toBe(0);
    expect(useTourStore.getState().gateLatched).toBe(false);
    expect(useTourStore.getState().reconciling).toBe(false);
    expect(useTourStore.getState().baseline).toEqual({
      structural: 0,
      disabled: 0,
      settled: false,
    });
  });

  // The contrast that makes the pair meaningful: finish DOES record.
  it("abandon leaves the invitation re-offerable where finish does not", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().abandon();
    expect(useTourStore.getState().completedTourIds).toEqual([]);

    useTourStore.getState().start("seq-1");
    useTourStore.getState().finish();
    expect(useTourStore.getState().completedTourIds).toEqual(["seq-1"]);
  });

  it("back never goes below zero", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().back();
    expect(useTourStore.getState().stepIndex).toBe(0);
  });

  it("persists only completedTourIds, never the mid-tour position", () => {
    useTourStore.getState().start("seq-1");
    useTourStore.getState().advance();
    useTourStore.getState().setLatched(true);
    useTourStore.getState().finish();

    const raw = localStorage.getItem("semantra.tour.v1");
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw as string);
    expect(persisted.state).toEqual({ completedTourIds: ["seq-1"] });
  });

  // #64 (audit F19): "Step Block 6" stayed in the top bar after the tour, as if
  // the visitor were still inside a beat. Ending the tour, however it ends,
  // releases the tour's timeline position, which is what the top-bar title and
  // the Scene Queries "Step" banner render from.
  describe("releases the tour's timeline position when the tour ends", () => {
    const tour = {
      id: "seq-tour",
      title: "Tour",
      blocks: [
        { id: "t1", enables: [] },
        { id: "t2", enables: [] },
      ],
    };
    const mine = { id: "seq-mine", title: "Mine", blocks: [{ id: "m1", enables: [] }] };

    beforeEach(() => {
      useSequenceStore.getState().setSequences([mine, tour], "seq-tour");
      useSequenceStore.getState().setCurrentBlockIndex(1);
      useTourStore.getState().start("seq-tour");
    });

    it.each(["finish", "skip", "abandon"] as const)("on %s", (end) => {
      useTourStore.getState()[end]();
      expect(useSequenceStore.getState().currentBlockIndex).toBeNull();
      // The timeline itself stays: its tiles are still there to scrub.
      expect(useSequenceStore.getState().activeSequenceId).toBe("seq-tour");
    });

    it("leaves another timeline's position alone if the visitor switched away mid-tour", () => {
      useSequenceStore.getState().setActiveSequenceId("seq-mine");
      useSequenceStore.getState().setCurrentBlockIndex(0);

      useTourStore.getState().finish();

      expect(useSequenceStore.getState().currentBlockIndex).toBe(0);
    });
  });
});
