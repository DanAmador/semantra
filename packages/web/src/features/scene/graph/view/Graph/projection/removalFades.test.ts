import { afterEach, describe, expect, it } from "vitest";

import {
  MAX_FADING_LINKS,
  MAX_FADING_NODES,
  REMOVAL_FADE_MS,
  REMOVAL_LINK_FADE_MS,
  RETURN_HOLD_FRAMES,
  RemovalFades,
  __setRemovalFadesForTest,
  removalFadeShare,
} from "./removalFades";

import type { BrainLinkAttributes } from "@/entities/brain/model/graphologyBrain";
import { __resetClockForTest, __setClockForTest } from "@/shared/lib/deterministicClock";

const link = (id: string, source: string, target: string) =>
  ({ id, source, target, type: "contains" }) as BrainLinkAttributes;

/** A ledger on a clock the test moves by hand. */
const fadesAt = (options: ConstructorParameters<typeof RemovalFades>[0] = {}) => {
  let time = 1_000;
  const fades = new RemovalFades({ enabled: true, now: () => time, ...options });
  return {
    fades,
    advance: (ms: number) => {
      time += ms;
      fades.tick();
    },
  };
};

afterEach(() => {
  __resetClockForTest();
  __setRemovalFadesForTest(null);
});

describe("removalFadeShare (the fade curve)", () => {
  it("starts whole and ends at nothing, over about 200 ms", () => {
    expect(REMOVAL_FADE_MS).toBe(200);
    expect(removalFadeShare(0)).toBe(1);
    expect(removalFadeShare(REMOVAL_FADE_MS)).toBe(0);
    expect(removalFadeShare(REMOVAL_FADE_MS + 50)).toBe(0);
  });

  it("eases in: the ghost holds for a beat, then goes", () => {
    expect(removalFadeShare(50)).toBeCloseTo(1 - 0.25 ** 2);
    expect(removalFadeShare(100)).toBeCloseTo(0.75);
    expect(removalFadeShare(150)).toBeCloseTo(1 - 0.75 ** 2);
    // The first half keeps more than half; the last quarter drops the most.
    expect(removalFadeShare(100) - removalFadeShare(150)).toBeGreaterThan(removalFadeShare(50) - removalFadeShare(100));
  });

  it("only ever falls", () => {
    let previous = 1;
    for (let elapsed = 0; elapsed <= REMOVAL_FADE_MS; elapsed += 5) {
      const share = removalFadeShare(elapsed);
      expect(share).toBeLessThanOrEqual(previous);
      previous = share;
    }
  });

  it("scales to another duration, and a fade of no length is already over", () => {
    expect(removalFadeShare(150, 300)).toBeCloseTo(0.75);
    expect(removalFadeShare(0, 0)).toBe(0);
    expect(removalFadeShare(-10)).toBe(1);
    expect(removalFadeShare(Number.NaN)).toBe(0);
  });
});

describe("RemovalFades (one batch per removal pass)", () => {
  it("keeps a pass's nodes fading for the fade, then lets them go, and its links a little later", () => {
    const { fades, advance } = fadesAt();
    expect(fades.begin(new Set(["a", "b"]), [link("e1", "a", "hub")])).toBe(true);
    expect(fades.batches).toHaveLength(1);
    expect(fades.isFadingNode("a")).toBe(true);
    expect(fades.isFadingLink("e1")).toBe(true);
    expect(fades.nodeShare(fades.batches[0])).toBe(1);

    advance(100);
    expect(fades.nodeShare(fades.batches[0])).toBeCloseTo(0.75);
    advance(REMOVAL_FADE_MS - 101);
    expect(fades.isFadingNode("a")).toBe(true);

    advance(1);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.isFadingNode("b")).toBe(false);
    // Links run the link cross-fade's own length (the edge shader's), so they reach nothing.
    expect(REMOVAL_LINK_FADE_MS).toBe(300);
    expect(fades.isFadingLink("e1")).toBe(true);
    expect(fades.hasFades()).toBe(true);

    advance(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    expect(fades.isFadingLink("e1")).toBe(false);
    expect(fades.hasFades()).toBe(false);
    expect(fades.batches).toHaveLength(0);
  });

  it("ends a node's ghost at once when it comes back, and only that one", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a", "b"]), []);
    advance(80);
    const version = fades.version;

    fades.cancelNode("a");

    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.isFadingNode("b")).toBe(true);
    expect(fades.ownsNode(fades.batches[0], "a")).toBe(false);
    expect(fades.version).toBeGreaterThan(version);
    // Cancelling what is not fading changes nothing.
    fades.cancelNode("a");
    fades.cancelNode("never");
    expect(fades.version).toBe(version + 1);
  });

  it("lets a later pass take over a node removed again, fading from its own start", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    advance(150);
    fades.cancelNode("a");
    fades.begin(new Set(["a"]), []);
    const [first, second] = fades.batches;

    expect(fades.ownsNode(first, "a")).toBe(false);
    expect(fades.ownsNode(second, "a")).toBe(true);
    expect(fades.nodeShare(second)).toBe(1);

    // The first pass's end does not take the node from the second.
    advance(60);
    expect(fades.isFadingNode("a")).toBe(true);
  });

  it("does nothing for an empty pass", () => {
    const { fades } = fadesAt();
    expect(fades.begin(new Set(), [])).toBe(false);
    expect(fades.version).toBe(0);
  });

  it("clears every fade at once (a cleared Scene)", () => {
    const { fades } = fadesAt();
    fades.begin(new Set(["a"]), [link("e1", "a", "b")]);
    fades.clear();
    expect(fades.hasFades()).toBe(false);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.isFadingLink("e1")).toBe(false);
  });

  // The edge buffers are redrawn when `version` moves, and only let ghost links go when
  // `expiredVersion` does: a fade that runs its course costs the one redraw it starts with.
  it("asks for a redraw when a fade starts, and for no more when it runs out", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), [link("e1", "a", "hub")]);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 0]);

    advance(REMOVAL_FADE_MS);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 1]);
    advance(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 2]);
    // Nothing left: later frames change nothing.
    advance(500);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 2]);
  });

  it("says nothing at the node fade's time for a pass of links alone", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(), [link("e1", "a", "hub")]);
    advance(REMOVAL_FADE_MS);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 0]);
    expect(fades.isFadingLink("e1")).toBe(true);

    advance(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    expect([fades.version, fades.expiredVersion]).toEqual([1, 1]);
    expect(fades.hasFades()).toBe(false);
  });

  it("lets a pass of nodes alone go when they are done, without waiting out the link fade", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    advance(REMOVAL_FADE_MS);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.hasFades()).toBe(false);
    expect(fades.expiredVersion).toBe(1);
  });

  it("says nothing when the nodes whose time is up already came back", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    fades.cancelNode("a");
    const version = fades.version;
    advance(REMOVAL_FADE_MS);
    expect([fades.version, fades.expiredVersion]).toEqual([version, 0]);
  });

  // A batch leaves once it owns nothing. Dropped at the link fade's end with its nodes still
  // fading, they read as fading for good and their ghost slots were never let go.
  it("keeps a pass's nodes fading to their end when the link fade is the shorter one", () => {
    const { fades, advance } = fadesAt({ nodeFadeMs: 200, linkFadeMs: 80 });
    fades.begin(new Set(["a", "b"]), [link("e1", "a", "hub")]);

    advance(80);
    expect(fades.isFadingLink("e1")).toBe(false);
    expect(fades.isFadingNode("a")).toBe(true);
    // Still a batch: its ghosts go on fading on its clock, and frames keep coming.
    expect(fades.batches).toHaveLength(1);
    expect(fades.hasFades()).toBe(true);
    advance(20);
    expect(fades.nodeShare(fades.batches[0])).toBeCloseTo(0.75);

    advance(100);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.isFadingNode("b")).toBe(false);
    expect(fades.hasFades()).toBe(false);
    expect(fades.batches).toHaveLength(0);
    // And a later frame finds nothing held over.
    advance(1_000);
    expect(fades.isFadingNode("a")).toBe(false);
  });

  it("reads the injectable clock seam by default", () => {
    let time = 5_000;
    __setClockForTest({ now: () => time });
    const fades = new RemovalFades({ enabled: true });
    fades.begin(new Set(["a"]), []);
    time += REMOVAL_FADE_MS;
    fades.tick();
    expect(fades.isFadingNode("a")).toBe(false);
  });
});

// The brain adds a fading node again; the projection takes it in an animation frame later
// (`cancelNode`). A render frame can come first, and if it is the fade's last, the ghost's slot
// must not be let go, or the node joins in a fresh one at the origin.
describe("RemovalFades holding a node on its way back", () => {
  it("keeps it past its fade's end until the projection takes it in", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a", "b"]), []);
    advance(REMOVAL_FADE_MS - 1);
    fades.holdNode("a");

    // The fade's last frame: b goes, a's slot stays, though its batch no longer paints it.
    advance(1);
    expect(fades.isFadingNode("b")).toBe(false);
    expect(fades.isFadingNode("a")).toBe(true);
    expect(fades.batches).toHaveLength(0);
    expect(fades.hasFades()).toBe(true);

    const version = fades.version;
    fades.cancelNode("a");
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.hasFades()).toBe(false);
    expect(fades.version).toBe(version + 1);
  });

  it("goes on fading meanwhile, and lets go after a couple of frames when the node stays out", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    advance(REMOVAL_FADE_MS - 1);
    fades.holdNode("a");
    expect(fades.ownsNode(fades.batches[0], "a")).toBe(true);

    advance(1);
    const expired = fades.expiredVersion;
    for (let frame = 1; frame < RETURN_HOLD_FRAMES; frame += 1) advance(16);
    expect(fades.isFadingNode("a")).toBe(true);
    expect(fades.expiredVersion).toBe(expired);

    advance(16);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.hasFades()).toBe(false);
    // Its ghost links are let go with it.
    expect(fades.expiredVersion).toBe(expired + 1);
  });

  it("changes nothing for a node with frames of its fade left", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    fades.holdNode("a");
    for (let frame = 0; frame <= RETURN_HOLD_FRAMES; frame += 1) advance(16);
    expect(fades.isFadingNode("a")).toBe(true);
    expect(fades.expiredVersion).toBe(0);
    advance(REMOVAL_FADE_MS);
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.hasFades()).toBe(false);
  });

  it("holds nothing that is not fading, and a pass that removes the node again starts over", () => {
    const { fades, advance } = fadesAt();
    fades.holdNode("never");
    expect(fades.isFadingNode("never")).toBe(false);
    expect(fades.hasFades()).toBe(false);

    fades.begin(new Set(["a"]), []);
    fades.holdNode("a");
    advance(50);
    fades.begin(new Set(["a"]), []);
    advance(REMOVAL_FADE_MS);
    // The second pass's fade ended with no hold left over from the first.
    expect(fades.isFadingNode("a")).toBe(false);
  });

  it("is cleared with everything else", () => {
    const { fades, advance } = fadesAt();
    fades.begin(new Set(["a"]), []);
    advance(REMOVAL_FADE_MS - 1);
    fades.holdNode("a");
    advance(1);
    fades.clear();
    expect(fades.isFadingNode("a")).toBe(false);
    expect(fades.hasFades()).toBe(false);
  });
});

describe("RemovalFades under reduced motion", () => {
  it("fades nothing: a removal lands at once", () => {
    const { fades } = fadesAt({ motionReduced: () => true });
    expect(fades.isOn()).toBe(false);
    expect(fades.begin(new Set(["a"]), [link("e1", "a", "b")])).toBe(false);
    expect(fades.hasFades()).toBe(false);
  });

  it("follows the preference changing: switched on mid-fade, every ghost ends on the next frame", () => {
    let reduced = false;
    const { fades, advance } = fadesAt({ motionReduced: () => reduced });
    fades.begin(new Set(["a"]), [link("e1", "a", "b")]);
    advance(50);
    expect(fades.isFadingNode("a")).toBe(true);

    reduced = true;
    advance(16);
    expect(fades.hasFades()).toBe(false);
    expect(fades.isFadingNode("a")).toBe(false);

    reduced = false;
    expect(fades.begin(new Set(["b"]), [])).toBe(true);
  });
});

describe("RemovalFades in tests", () => {
  it("is off unless a test opts in, so other tests see removals land at once", () => {
    expect(new RemovalFades().isOn()).toBe(false);
    expect(new RemovalFades().begin(new Set(["a"]), [])).toBe(false);

    __setRemovalFadesForTest({ enabled: true });
    expect(new RemovalFades().isOn()).toBe(true);
  });
});

describe("RemovalFades batch size", () => {
  const ids = (count: number, prefix = "n") => new Set(Array.from({ length: count }, (_, index) => `${prefix}${index}`));

  it("fades a big pass as one batch, up to the node cap", () => {
    const { fades } = fadesAt();
    expect(MAX_FADING_NODES).toBe(2_000);
    expect(fades.begin(ids(MAX_FADING_NODES), [])).toBe(true);
    expect(fades.batches).toHaveLength(1);
    expect(fades.batches[0].nodeIds).toHaveLength(MAX_FADING_NODES);
    expect(fades.version).toBe(1);
  });

  it("lets a pass past the node cap leave at once, unfaded", () => {
    const { fades } = fadesAt();
    expect(fades.begin(ids(MAX_FADING_NODES + 1), [])).toBe(false);
    expect(fades.hasFades()).toBe(false);
    expect(fades.version).toBe(0);
  });

  it("counts what is already fading against the cap", () => {
    const { fades } = fadesAt({ maxNodes: 10 });
    expect(fades.begin(ids(6, "a"), [])).toBe(true);
    expect(fades.begin(ids(5, "b"), [])).toBe(false);
    expect(fades.begin(ids(4, "c"), [])).toBe(true);
  });

  it("lets a pass past the link cap leave at once, nodes and all", () => {
    const { fades } = fadesAt({ maxLinks: 2 });
    const links = [link("e1", "a", "b"), link("e2", "a", "c"), link("e3", "a", "d")];
    expect(MAX_FADING_LINKS).toBe(3_000);
    expect(fades.begin(new Set(["a"]), links)).toBe(false);
    expect(fades.isFadingNode("a")).toBe(false);
  });
});
