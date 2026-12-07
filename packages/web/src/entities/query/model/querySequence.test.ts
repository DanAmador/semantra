import { describe, expect, it } from "vitest";

import { liveGroupingQuery } from "./liveGrouping";
import {
  blockDrift,
  captureBlock,
  capturableHandles,
  sequenceUniverse,
  type CapturableQuery,
  type QueryBlock,
  type QuerySequence,
} from "./querySequence";

const sequence = (blocks: Array<string[]>): QuerySequence => ({
  id: "seq1",
  title: "Test",
  blocks: blocks.map((enables, i) => ({ id: `b${i}`, enables })),
});

describe("sequenceUniverse", () => {
  it("unions every handle any block mentions", () => {
    expect(sequenceUniverse(sequence([["a", "b"], ["b", "c"]]))).toEqual(["a", "b", "c"]);
  });

  it("preserves first-mention order so reconciliation is deterministic", () => {
    expect(sequenceUniverse(sequence([["z"], ["a"], ["z", "m"]]))).toEqual(["z", "a", "m"]);
  });

  it("is empty for a sequence of empty blocks", () => {
    // An empty block is a legitimate state meaning "clear the scene" (spec §7).
    expect(sequenceUniverse(sequence([[], []]))).toEqual([]);
  });
});

describe("captureBlock", () => {
  const q = (over: Partial<CapturableQuery>): CapturableQuery => ({
    id: "id",
    handle: "h",
    producer: { kind: "remote" },
    ...over,
  });

  it("captures enabled user queries by handle", () => {
    const block = captureBlock(
      [q({ id: "1", handle: "seed" }), q({ id: "2", handle: "path" })],
      { id: "b1", label: "Seed" },
    );
    expect(block).toEqual({ id: "b1", label: "Seed", enables: ["seed", "path"] });
  });

  it("excludes disabled queries", () => {
    const block = captureBlock([q({ handle: "off", enabled: false })], { id: "b1" });
    expect(block.enables).toEqual([]);
  });

  it("excludes transient system machinery", () => {
    const block = captureBlock([q({ handle: "hover", transient: true })], { id: "b1" });
    expect(block.enables).toEqual([]);
  });

  it("excludes kind-hide and selection queries even when they carry origin: \"user\"", () => {
    // Correction C3: these pass `isSerializableQuery` on purpose. The real
    // persisted selection row is `{ id: "selection:current", handle: "selection",
    // origin: "user", producer: { kind: "pipeline" }, ... }` -- it carries an
    // EXPLICIT `origin: "user"`, not an absent one. `isSystemQuery` checks
    // `origin` first and short-circuits, so `isUserQuery` alone is fooled by this
    // row and returns true. Only the additional `queryRole` check (which reads
    // the `selection:`/`kind-hide:` id prefix) catches it. These literals must
    // carry `origin: "user"` for that reason: without it, this test would pass
    // even against the buggy filter that started this bug.
    const block = captureBlock(
      [
        q({ id: "kind-hide:Person", handle: "kh", origin: "user" }),
        q({ id: "selection:1", handle: "sel", origin: "user" }),
      ],
      { id: "b1" },
    );
    expect(block.enables).toEqual([]);
  });

  it("still captures load-all: and attach: rows, which isSerializableQuery admits deliberately", () => {
    // queryRole has no id-prefix entry for "load-all:" or "attach:", so it falls
    // through to the "structural" default and these stay captured. Pins this so
    // a future tightening of the role test cannot silently drop them again.
    const block = captureBlock(
      [
        q({ id: "load-all:wikidata", handle: "load-all", origin: "user" }),
        q({ id: "attach:source1", handle: "attach", origin: "user" }),
      ],
      { id: "b1" },
    );
    expect(block.enables).toEqual(["load-all", "attach"]);
  });

  it("allows an empty block, which means clear the scene", () => {
    expect(captureBlock([], { id: "b1" })).toEqual({ id: "b1", enables: [] });
  });

  it("leaves view absent so capture never stomps the viewer's 2D/3D choice", () => {
    expect(captureBlock([q({ handle: "a" })], { id: "b1" }).view).toBeUndefined();
  });
});

describe("blockDrift", () => {
  const q = (over: Partial<CapturableQuery>): CapturableQuery => ({
    id: "id",
    handle: "h",
    producer: { kind: "remote" },
    ...over,
  });
  const block = (enables: string[]): QueryBlock => ({ id: "b1", enables });

  it("reports no drift when the scene matches what the block declares", () => {
    const drift = blockDrift(block(["seed", "path"]), [
      q({ id: "1", handle: "seed" }),
      q({ id: "2", handle: "path" }),
    ]);
    expect(drift).toEqual({ added: [], removed: [], drifted: false });
  });

  // `enables` order is capture order and carries no meaning, so the comparison
  // must be set-based or every block would read as drifted after a reorder.
  it("ignores ordering differences", () => {
    const drift = blockDrift(block(["path", "seed"]), [
      q({ id: "1", handle: "seed" }),
      q({ id: "2", handle: "path" }),
    ]);
    expect(drift.drifted).toBe(false);
  });

  it("reports a query enabled in the scene but not declared as added", () => {
    const drift = blockDrift(block(["seed"]), [
      q({ id: "1", handle: "seed" }),
      q({ id: "2", handle: "extra" }),
    ]);
    expect(drift).toEqual({ added: ["extra"], removed: [], drifted: true });
  });

  // The case the whole feature exists for: toggling a query off in the Scene
  // Queries panel used to vanish silently on the next block click.
  it("reports a declared query switched off in the scene as removed", () => {
    const drift = blockDrift(block(["seed", "path"]), [
      q({ id: "1", handle: "seed" }),
      q({ id: "2", handle: "path", enabled: false }),
    ]);
    expect(drift).toEqual({ added: [], removed: ["path"], drifted: true });
  });

  /**
   * Drift MUST use captureBlock's exact filter. The shipped selection row carries
   * an explicit `origin: "user"`, so an origin-only test would treat it as a live
   * query the block failed to declare and report permanent phantom drift.
   */
  it("does not count non-structural machinery rows as drift", () => {
    const drift = blockDrift(block(["seed"]), [
      q({ id: "1", handle: "seed" }),
      q({
        id: "selection:current",
        handle: "selection",
        origin: "user",
        producer: { kind: "pipeline" },
      }),
    ]);
    expect(drift.drifted).toBe(false);
  });
});

describe("narration fields", () => {
  it("captureBlock never invents narration", () => {
    const block = captureBlock([{ id: "a", handle: "h1", origin: "user" }], { id: "b1" });
    expect(block.narration).toBeUndefined();
    expect(block.gate).toBeUndefined();
    expect(block.anchor).toBeUndefined();
  });

  it("drift ignores narration entirely", () => {
    const block = {
      id: "b1",
      enables: ["h1"],
      narration: { title: "T", body: "B" },
      gate: "material-added" as const,
    };
    const drift = blockDrift(block, [{ id: "a", handle: "h1", origin: "user" }]);
    expect(drift.drifted).toBe(false);
  });
});

describe("capturableHandles and the live Group by (scene-chrome R21)", () => {
  it("never records the live Group by: it is system machinery, saved with the Workspace but not a Block's", () => {
    const live = liveGroupingQuery({ keys: [{ kind: "folder" }] }, new Set());
    expect(capturableHandles([live])).toEqual([]);
    expect(captureBlock([live]).enables).toEqual([]);
  });
});

describe("Grouping lines in a Block (scene-chrome R24, CR8)", () => {
  const spec = (kind: "folder" | "community") => ({
    keys: [kind === "folder" ? ({ kind: "folder" } as const) : ({ kind: "algorithm", algorithm: "louvain" } as const)],
  });
  const live = liveGroupingQuery(spec("folder"), new Set());
  // A frozen copy: a user-origin, structural, enabled line that draws nothing.
  const copyOf = (handle: string, kind: "folder" | "community"): CapturableQuery & { producer: { kind: "grouping" } } => ({
    id: `grouping:${handle}`,
    handle,
    origin: "user",
    producer: { kind: "grouping" },
    ...spec(kind),
  });
  const plain = (handle: string): CapturableQuery => ({ id: handle, handle, producer: { kind: "remote" } });

  it("capturableHandles leaves out every Grouping line, the live one and a frozen copy alike", () => {
    expect(capturableHandles([plain("seed"), live, copyOf("groupfolder", "folder")])).toEqual(["seed"]);
  });

  it("captureBlock adds extraHandles after the capturable ones, once", () => {
    const block = captureBlock([plain("seed"), copyOf("groupfolder", "folder")], {
      id: "b1",
      extraHandles: ["groupfolder", "groupfolder"],
    });
    expect(block.enables).toEqual(["seed", "groupfolder"]);
  });

  it("captureBlock with no extraHandles adds nothing", () => {
    expect(captureBlock([plain("seed")], { id: "b1", extraHandles: [] }).enables).toEqual(["seed"]);
  });

  it("blockDrift reports no drift for a Block naming a copy while the live line has the same spec", () => {
    const drift = blockDrift({ id: "b1", enables: ["seed", "groupfolder"] }, [
      plain("seed"),
      live,
      copyOf("groupfolder", "folder"),
    ]);
    expect(drift).toEqual({ added: [], removed: [], drifted: false });
  });

  // A Grouping handle is not compared (R24): the copy is not "declared but not enabled in the
  // Scene" because the Scene's Group by is the live line, whatever spec it has now. Drift on the
  // Block's other handles still shows.
  it("blockDrift lists no Grouping handle as removed when the live line has a different spec", () => {
    const queries = [plain("seed"), liveGroupingQuery(spec("community"), new Set()), copyOf("groupfolder", "folder")];
    expect(blockDrift({ id: "b1", enables: ["seed", "groupfolder"] }, queries)).toEqual({
      added: [],
      removed: [],
      drifted: false,
    });
    expect(blockDrift({ id: "b1", enables: ["groupfolder"] }, queries)).toEqual({
      added: ["seed"],
      removed: [],
      drifted: true,
    });
  });

  it("blockDrift lists no Grouping handle as added: a kept copy the Block does not name is not drift", () => {
    const drift = blockDrift({ id: "b1", enables: ["seed"] }, [plain("seed"), copyOf("groupfolder", "folder")]);
    expect(drift.drifted).toBe(false);
  });
});

describe("an ordered Timeline's hide query ids (review finding 12)", () => {
  it("parses back the Timeline a hide query belongs to, and nothing else", async () => {
    const { belowQueryId, hideQueryId, timelineOfHide } = await import("./querySequence");
    expect(timelineOfHide(hideQueryId("order-by:abc", 3))).toBe("order-by:abc");
    expect(timelineOfHide(belowQueryId("order-by:abc", 12))).toBe("order-by:abc");
    expect(timelineOfHide("order-by:abc:hide:x")).toBeUndefined();
    expect(timelineOfHide("order-by:abc")).toBeUndefined();
    expect(timelineOfHide("kind-hide:note")).toBeUndefined();
  });
});
