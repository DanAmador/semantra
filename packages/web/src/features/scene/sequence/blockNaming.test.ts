import { describe, expect, it } from "vitest";

import { blockTitle, captureLabel } from "./blockNaming";

describe("captureLabel", () => {
  // Capture names the new block after the NEWEST user query in the scene, the
  // one the visitor most likely just made. Store order is insertion order
  // (`upsert` appends new ids), so the newest is the last capturable row.
  it("names the capture after the newest capturable query", () => {
    expect(
      captureLabel([
        { id: "q1", handle: "seed", label: "Seed", producer: { kind: "remote" } },
        { id: "q2", handle: "path", label: "Rome to Paris", producer: { kind: "remote" } },
      ]),
    ).toBe("Rome to Paris");
  });

  it("skips rows a capture would not record: switched off, system, and machinery", () => {
    expect(
      captureLabel([
        { id: "q1", handle: "seed", label: "Seed", producer: { kind: "remote" } },
        { id: "q2", handle: "off", label: "Off", enabled: false, producer: { kind: "remote" } },
        { id: "q3", handle: "sys", label: "System", origin: "system", producer: { kind: "pipeline" } },
        {
          // The real selection row claims `origin: "user"`; only its id prefix
          // gives it away, exactly as in `capturableHandles`.
          id: "selection:current",
          handle: "selection",
          label: "Selection",
          origin: "user",
          producer: { kind: "pipeline" },
        },
      ]),
    ).toBe("Seed");
  });

  // Undefined, not "Block N": the tile already falls back to its POSITION, and a
  // stored "Block 3" would go stale the moment the block is moved.
  it("returns undefined when there is nothing capturable or it has no usable label", () => {
    expect(captureLabel([])).toBeUndefined();
    expect(
      captureLabel([{ id: "q1", handle: "seed", label: "   ", producer: { kind: "remote" } }]),
    ).toBeUndefined();
    expect(captureLabel([{ id: "q1", handle: "seed", producer: { kind: "remote" } }])).toBeUndefined();
  });

  it("never borrows an OLDER query's name when the newest one is unlabelled", () => {
    expect(
      captureLabel([
        { id: "q1", handle: "seed", label: "Seed", producer: { kind: "remote" } },
        { id: "q2", handle: "path", producer: { kind: "remote" } },
      ]),
    ).toBeUndefined();
  });

  it("trims the label it takes", () => {
    expect(
      captureLabel([{ id: "q1", handle: "seed", label: "  Seed  ", producer: { kind: "remote" } }]),
    ).toBe("Seed");
  });
});

describe("blockTitle", () => {
  // One precedence for every surface that names a block (tile, top bar, Scene
  // Queries header), so the same block never goes by two names on screen.
  it("prefers an explicit label, since renaming is a deliberate act", () => {
    expect(
      blockTitle({ id: "b", enables: [], label: "Mine", narration: { title: "Beat", body: "" } }, 0),
    ).toBe("Mine");
  });

  it("falls back to the beat's narration title", () => {
    expect(blockTitle({ id: "b", enables: [], narration: { title: "Beat", body: "" } }, 0)).toBe(
      "Beat",
    );
  });

  it("falls back to the 1-based position last", () => {
    expect(blockTitle({ id: "b", enables: [] }, 2)).toBe("Block 3");
  });
});
