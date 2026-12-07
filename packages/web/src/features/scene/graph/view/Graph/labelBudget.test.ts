import { describe, expect, it } from "vitest";

import {
  LABEL_BUDGET,
  LABEL_BUDGET_COMPACT,
  LABEL_REFRESH_MS,
  LABEL_REST_MS,
  LABEL_SERENDIPITY,
  ROLE_ZOOM,
  chooseShownLabels,
  compareLabelRank,
  labelBoxAt,
  labelBudgetFor,
  labelRankDelay,
  serendipityLabels,
  type LabelCandidate,
  type LabelSpot,
} from "./labelBudget";

const W = 1000;
const H = 800;

/** A 40 x 20 px label box centred on (x, y). */
const box = (x: number, y: number): LabelSpot => ({ kind: "box", x0: x - 20, y0: y - 10, x1: x + 20, y1: y + 10 });

/** Candidate `i` on its own spot of a 10-column grid, so no two boxes touch. */
const gridSpot = (i: number): LabelSpot => box(60 + (i % 10) * 90, 40 + Math.floor(i / 10) * 40);

const candidate = (id: string, overrides: Partial<LabelCandidate> = {}): LabelCandidate => ({
  id,
  depth: null,
  degree: 0,
  pinned: false,
  spot: { kind: "pending" },
  ...overrides,
});

/** `count` candidates, id `c<i>` ranked i-th (more links for smaller i), spread on the grid. */
const ranked = (count: number): LabelCandidate[] =>
  Array.from({ length: count }, (_, i) =>
    candidate(`c${String(i).padStart(3, "0")}`, { degree: count - i, spot: gridSpot(i) }),
  );

const choose = (
  candidates: LabelCandidate[],
  options: Partial<{ budget: number; previous: ReadonlySet<string>; width: number; height: number }> = {},
) =>
  chooseShownLabels(candidates, {
    width: options.width ?? W,
    height: options.height ?? H,
    budget: options.budget ?? LABEL_BUDGET,
    previous: options.previous ?? new Set(),
  });

const sorted = (ids: Iterable<string>) => [...ids].sort();

describe("compareLabelRank", () => {
  it("ranks a shallower Hierarchy depth first, then more links, then the id", () => {
    const list = [
      candidate("deep-hub", { depth: 4, degree: 50 }),
      candidate("root-child", { depth: 1, degree: 1 }),
      candidate("b", { depth: 2, degree: 3 }),
      candidate("a", { depth: 2, degree: 3 }),
      candidate("mid-hub", { depth: 2, degree: 9 }),
    ];
    expect(list.sort(compareLabelRank).map((c) => c.id)).toEqual(["root-child", "mid-hub", "a", "b", "deep-hub"]);
  });

  it("ranks a node outside the Hierarchy after every node inside it", () => {
    const list = [candidate("outside", { depth: null, degree: 99 }), candidate("inside", { depth: 7, degree: 0 })];
    expect(list.sort(compareLabelRank).map((c) => c.id)).toEqual(["inside", "outside"]);
  });

  it("ranks by links alone when the Scene has no Hierarchy", () => {
    const list = [candidate("few", { degree: 1 }), candidate("many", { degree: 8 }), candidate("some", { degree: 4 })];
    expect(list.sort(compareLabelRank).map((c) => c.id)).toEqual(["many", "some", "few"]);
  });
});

describe("chooseShownLabels", () => {
  it("shows nothing for no candidates", () => {
    expect(choose([]).size).toBe(0);
  });

  it("shows the budget's worth of labels, the highest ranked", () => {
    const shown = choose(ranked(50), { budget: 10 });
    expect(sorted(shown)).toEqual(ranked(10).map((c) => c.id));
  });

  it("shows every label when they fit the budget", () => {
    expect(choose(ranked(5), { budget: 10 }).size).toBe(5);
  });

  it("ranks by depth before links", () => {
    const candidates = [
      candidate("hub", { depth: 3, degree: 40, spot: gridSpot(0) }),
      candidate("folder-file", { depth: 1, degree: 1, spot: gridSpot(1) }),
    ];
    expect([...choose(candidates, { budget: 1 })]).toEqual(["folder-file"]);
  });

  it("always shows a pinned label, outside the budget and wherever it is", () => {
    const candidates = [
      ...ranked(20),
      candidate("hovered", { pinned: true, spot: gridSpot(55) }),
      candidate("selected-offscreen", { pinned: true, spot: box(-500, -500) }),
      candidate("path-behind", { pinned: true, spot: { kind: "behind" } }),
      candidate("path-pending", { pinned: true }),
    ];
    const shown = choose(candidates, { budget: 5 });
    for (const id of ["hovered", "selected-offscreen", "path-behind", "path-pending"]) expect(shown.has(id)).toBe(true);
    // The pins do not use up the budget.
    expect(shown.size).toBe(5 + 4);
  });

  it("shows only pinned labels with a budget of zero", () => {
    const shown = choose([...ranked(5), candidate("hovered", { pinned: true, spot: gridSpot(9) })], { budget: 0 });
    expect([...shown]).toEqual(["hovered"]);
  });

  it("keeps a ranked label off a pinned one's box", () => {
    const candidates = [
      candidate("top", { degree: 9, spot: box(100, 100) }),
      candidate("hovered", { pinned: true, spot: box(110, 105) }),
    ];
    expect(sorted(choose(candidates))).toEqual(["hovered"]);
  });

  it("lets pinned labels overlap each other", () => {
    const candidates = [
      candidate("a", { pinned: true, spot: box(100, 100) }),
      candidate("b", { pinned: true, spot: box(105, 100) }),
    ];
    expect(sorted(choose(candidates))).toEqual(["a", "b"]);
  });

  it("drops a label that would sit on a higher-ranked one, and fills its slot with the next", () => {
    const candidates = [
      candidate("first", { degree: 9, spot: box(100, 100) }),
      candidate("on-top", { degree: 8, spot: box(120, 105) }),
      candidate("clear", { degree: 7, spot: box(400, 400) }),
    ];
    expect(sorted(choose(candidates, { budget: 2 }))).toEqual(["clear", "first"]);
  });

  it("never shows a label whose node is behind the camera or off screen", () => {
    const candidates = [
      candidate("behind", { degree: 9, spot: { kind: "behind" } }),
      candidate("left", { degree: 8, spot: box(-60, 100) }),
      candidate("below", { degree: 7, spot: box(100, H + 60) }),
      candidate("on", { degree: 1, spot: box(100, 100) }),
    ];
    expect(sorted(choose(candidates))).toEqual(["on"]);
  });

  it("ranks labels with no position yet after every placed one, and lets them fill what is left", () => {
    const candidates = [
      candidate("pending-hub", { degree: 99 }),
      candidate("placed-a", { degree: 1, spot: gridSpot(0) }),
      candidate("placed-b", { degree: 1, spot: gridSpot(1) }),
    ];
    expect(sorted(choose(candidates, { budget: 2 }))).toEqual(["placed-a", "placed-b"]);
    expect(sorted(choose(candidates, { budget: 3 }))).toEqual(["pending-hub", "placed-a", "placed-b"]);
  });

  describe("hysteresis", () => {
    const tenOf = (list: LabelCandidate[]) => choose(list, { budget: 10, previous: new Set(["c010"]) });

    it("keeps a shown label that slips just past the cutoff", () => {
      // c010 ranks 11th, inside the margin (10 / 0.85 rounds up to 12): it stays, and the 10th, new, waits.
      const shown = tenOf(ranked(30));
      expect(shown.has("c010")).toBe(true);
      expect(shown.has("c009")).toBe(false);
      expect(shown.size).toBe(10);
    });

    it("drops a shown label that falls well below the cutoff", () => {
      const shown = choose(ranked(30), { budget: 10, previous: new Set(["c020"]) });
      expect(shown.has("c020")).toBe(false);
      expect(sorted(shown)).toEqual(ranked(10).map((c) => c.id));
    });

    it("keeps a shown label in place against a higher-ranked newcomer that would cover it", () => {
      const candidates = [
        candidate("newcomer", { degree: 9, spot: box(100, 100) }),
        candidate("shown", { degree: 8, spot: box(115, 100) }),
      ];
      expect([...choose(candidates, { previous: new Set(["shown"]) })]).toEqual(["shown"]);
      expect([...choose(candidates)]).toEqual(["newcomer"]);
    });

    it("keeps a shown label whose node drifts just past the screen's edge, but not a new one there", () => {
      const nearEdge = [candidate("edge", { spot: box(W + 15, 100) })];
      expect(choose(nearEdge, { previous: new Set(["edge"]) }).has("edge")).toBe(true);
      expect(choose(nearEdge).has("edge")).toBe(false);
      const farOut = [candidate("edge", { spot: box(W + 200, 100) })];
      expect(choose(farOut, { previous: new Set(["edge"]) }).has("edge")).toBe(false);
    });

    it("gives the same answer twice in a row for a still scene", () => {
      const list = [...ranked(80)];
      // Pile a few onto each other so the overlap pass has work to do.
      list.push(candidate("pile-a", { degree: 60, spot: gridSpot(3) }), candidate("pile-b", { degree: 59, spot: gridSpot(3) }));
      const first = choose(list, { budget: 25 });
      const second = choose(list, { budget: 25, previous: first });
      expect(sorted(second)).toEqual(sorted(first));
    });
  });

  describe("obstacles (Group names)", () => {
    // A Group name's box, sitting over the first grid spot.
    const groupName = { x0: 40, x1: 80, y0: 30, y1: 50 };

    it("hides an unpinned label that overlaps an obstacle", () => {
      const candidates = [candidate("under-name", { degree: 9, spot: gridSpot(0) })];
      expect(choose(candidates).has("under-name")).toBe(true);
      const shown = chooseShownLabels(candidates, {
        width: W,
        height: H,
        budget: LABEL_BUDGET,
        previous: new Set(),
        obstacles: [groupName],
      });
      expect(shown.has("under-name")).toBe(false);
    });

    it("hides a shown label that a Group name drifts over, despite hysteresis", () => {
      const candidates = [candidate("under-name", { degree: 9, spot: gridSpot(0) })];
      const shown = chooseShownLabels(candidates, {
        width: W,
        height: H,
        budget: LABEL_BUDGET,
        previous: new Set(["under-name"]),
        obstacles: [groupName],
      });
      expect(shown.has("under-name")).toBe(false);
    });

    it("still shows a pinned label that overlaps an obstacle", () => {
      const candidates = [candidate("hovered", { pinned: true, spot: gridSpot(0) })];
      const shown = chooseShownLabels(candidates, {
        width: W,
        height: H,
        budget: LABEL_BUDGET,
        previous: new Set(),
        obstacles: [groupName],
      });
      expect([...shown]).toEqual(["hovered"]);
    });

    it("fills the slot of a label hidden by an obstacle with the next one down", () => {
      const candidates = [
        candidate("under-name", { degree: 9, spot: gridSpot(0) }),
        candidate("clear", { degree: 8, spot: gridSpot(1) }),
      ];
      const shown = chooseShownLabels(candidates, {
        width: W,
        height: H,
        budget: 1,
        previous: new Set(),
        obstacles: [groupName],
      });
      expect([...shown]).toEqual(["clear"]);
    });

    it("changes nothing when there are no obstacles, or none under a label", () => {
      const list = ranked(40);
      const expected = sorted(choose(list, { budget: 12 }));
      const withEmpty = chooseShownLabels(list, {
        width: W,
        height: H,
        budget: 12,
        previous: new Set(),
        obstacles: [],
      });
      expect(sorted(withEmpty)).toEqual(expected);
      const farAway = chooseShownLabels(list, {
        width: W,
        height: H,
        budget: 12,
        previous: new Set(),
        obstacles: [{ x0: 900, x1: 950, y0: 700, y1: 750 }],
      });
      expect(sorted(farAway)).toEqual(expected);
    });
  });

  it("does not depend on the candidates' order: ties break by id", () => {
    const list = Array.from({ length: 40 }, (_, i) => candidate(`n${i}`, { depth: i % 3, degree: i % 4, spot: gridSpot(i) }));
    const reversed = [...list].reverse();
    const shuffled = list.map((c, i) => ({ c, k: (i * 7919) % 41 })).sort((a, b) => a.k - b.k).map(({ c }) => c);
    const expected = sorted(choose(list, { budget: 12 }));
    expect(sorted(choose(reversed, { budget: 12 }))).toEqual(expected);
    expect(sorted(choose(shuffled, { budget: 12 }))).toEqual(expected);
  });

  it("handles thousands of candidates, and still shows at most the budget", () => {
    const list = Array.from({ length: 5000 }, (_, i) =>
      candidate(`n${i}`, { depth: i % 6, degree: i % 17, spot: box((i * 37) % W, (i * 53) % H) }),
    );
    const shown = choose(list, { budget: LABEL_BUDGET });
    expect(shown.size).toBeGreaterThan(0);
    expect(shown.size).toBeLessThanOrEqual(LABEL_BUDGET);
  });
});

describe("labelBudgetFor", () => {
  it("gives a phone-sized canvas a smaller budget", () => {
    expect(labelBudgetFor(1440)).toBe(LABEL_BUDGET);
    expect(labelBudgetFor(375)).toBe(LABEL_BUDGET_COMPACT);
    expect(LABEL_BUDGET_COMPACT).toBeLessThan(LABEL_BUDGET);
  });
});

describe("labelBoxAt", () => {
  const size = (spot: LabelSpot) => {
    if (spot.kind !== "box") throw new Error("expected a box");
    return { w: spot.x1 - spot.x0, h: spot.y1 - spot.y0, cx: (spot.x0 + spot.x1) / 2, cy: (spot.y0 + spot.y1) / 2 };
  };

  it("centres the box on the label's anchor", () => {
    const { cx, cy } = size(labelBoxAt(300, 200, "main.ts", 1));
    expect(cx).toBeCloseTo(300);
    expect(cy).toBeCloseTo(200);
  });

  it("grows with the text and with the on-screen scale", () => {
    expect(size(labelBoxAt(0, 0, "a much longer label", 1)).w).toBeGreaterThan(size(labelBoxAt(0, 0, "short", 1)).w);
    const small = size(labelBoxAt(0, 0, "main.ts", 0.5));
    const large = size(labelBoxAt(0, 0, "main.ts", 1));
    expect(large.w).toBeCloseTo(small.w * 2);
    expect(large.h).toBeCloseTo(small.h * 2);
  });

  it("wraps a long label at its spaces onto more lines rather than one runaway line", () => {
    const oneLine = size(labelBoxAt(0, 0, "word ".repeat(2).trim(), 1));
    const wrapped = size(labelBoxAt(0, 0, "word ".repeat(12).trim(), 1));
    expect(wrapped.h).toBeGreaterThan(oneLine.h);
    expect(wrapped.w).toBeLessThan(oneLine.w * 6);
  });

  it("keeps a long name with no spaces on one line, as troika draws it", () => {
    const short = size(labelBoxAt(0, 0, "x".repeat(10), 1));
    const long = size(labelBoxAt(0, 0, "x".repeat(60), 1));
    expect(long.h).toBeCloseTo(short.h);
    expect(long.w).toBeGreaterThan(short.w * 5);
  });
});

describe("labelRankDelay", () => {
  const clock = (overrides: Partial<Parameters<typeof labelRankDelay>[0]> = {}) => ({
    now: 10_000,
    urgent: false,
    cameraStale: false,
    layoutStale: false,
    cameraMovedAt: 0,
    rankedAt: 0,
    ...overrides,
  });

  it("ranks at once when the labels or the pins changed", () => {
    expect(labelRankDelay(clock({ urgent: true, cameraStale: true, cameraMovedAt: 10_000 }))).toBe(0);
  });

  it("has nothing to do while nothing moved", () => {
    expect(labelRankDelay(clock())).toBeNull();
  });

  it("waits for the camera to rest", () => {
    // Still moving this frame: wait the whole rest.
    expect(labelRankDelay(clock({ cameraStale: true, cameraMovedAt: 10_000 }))).toBe(LABEL_REST_MS);
    // Part way through the rest.
    expect(labelRankDelay(clock({ cameraStale: true, cameraMovedAt: 10_000 - 100 }))).toBe(LABEL_REST_MS - 100);
    // Rested: now.
    expect(labelRankDelay(clock({ cameraStale: true, cameraMovedAt: 10_000 - LABEL_REST_MS }))).toBe(0);
  });

  it("re-ranks a moving layout on a throttle, and only while the camera rests", () => {
    const layout = { layoutStale: true, cameraMovedAt: 0 };
    expect(labelRankDelay(clock({ ...layout, rankedAt: 10_000 - 100 }))).toBe(LABEL_REFRESH_MS - 100);
    expect(labelRankDelay(clock({ ...layout, rankedAt: 10_000 - LABEL_REFRESH_MS }))).toBe(0);
    expect(labelRankDelay(clock({ ...layout, rankedAt: 0, cameraMovedAt: 10_000 }))).toBe(LABEL_REST_MS);
  });

  it("does not hold a camera rest back for the layout throttle", () => {
    expect(
      labelRankDelay(clock({ cameraStale: true, layoutStale: true, cameraMovedAt: 10_000 - LABEL_REST_MS, rankedAt: 10_000 - 50 })),
    ).toBe(0);
  });
});

// scene-ux 091: a folded Group's hub label is ranked, not pinned, so a hub beside its territory's
// name (an obstacle) or beside another hub's label never draws on it.
describe("a hub label beside a Group name", () => {
  const options = { width: W, height: H, budget: LABEL_BUDGET, previous: new Set<string>() };
  const nameBox = { x0: 480, y0: 390, x1: 560, y1: 410 };

  it("is not shown over a territory name, and is shown once clear of it", () => {
    const over = candidate("hub:over", { spot: box(520, 398) });
    const clear = candidate("hub:clear", { spot: box(520, 440) });
    const shown = chooseShownLabels([over, clear], { ...options, obstacles: [nameBox] });
    expect([...shown]).toEqual(["hub:clear"]);
  });

  it("keeps the higher ranked of two hub labels that overlap", () => {
    const big = candidate("hub:big", { degree: 60, spot: box(300, 300) });
    const small = candidate("hub:small", { degree: 4, spot: box(310, 305) });
    expect([...chooseShownLabels([small, big], options)]).toEqual(["hub:big"]);
  });
});

describe("labels by role and zoom (semantra/obsidian-demo/149)", () => {
  /** `perRole` candidates of each role, 5 (Hub) down to 1, spread on the grid; ids `r<role>-<i>`. */
  const byRole = (perRole: number, zoom = 1): LabelCandidate[] =>
    [5, 4, 3, 2, 1].flatMap((role, r) =>
      Array.from({ length: perRole }, (_, i) =>
        candidate(`r${role}-${i}`, { role, zoom, spot: gridSpot(r * perRole + i) }),
      ),
    );
  const roleOf = (id: string) => Number(id.slice(1, 2));
  /** The roles shown, leaving out the serendipity picks. */
  const rolesShown = (candidates: LabelCandidate[], options: Parameters<typeof choose>[1] = {}) => {
    const lucky = serendipityLabels(candidates);
    return [...new Set([...choose(candidates, { budget: 1000, ...options })].filter((id) => !lucky.has(id)).map(roleOf))].sort();
  };

  it.each([
    [0.5, [5]],
    [1, [5]],
    [1.24, [5]],
    [1.25, [4, 5]],
    [2.2, [3, 4, 5]],
    [5, [2, 3, 4, 5]],
    [9, [1, 2, 3, 4, 5]],
    [40, [1, 2, 3, 4, 5]],
  ])("at %sx the default framing labels roles %j", (zoom, roles) => {
    expect(rolesShown(byRole(16, zoom))).toEqual(roles);
  });

  it("steps at 1.25x, 2.2x, 5x and 9x the default framing, Hubs at any zoom", () => {
    expect(ROLE_ZOOM).toEqual({ 5: 0, 4: 1.25, 3: 2.2, 2: 5, 1: 9 });
  });

  it("reads each node's own zoom: a near node's lower role is labelled before a far one's", () => {
    const near = candidate("near", { role: 3, zoom: 2.5, spot: gridSpot(0) });
    const far = candidate("far", { role: 3, zoom: 1, spot: gridSpot(1) });
    // Enough other low roles that neither is a serendipity pick.
    const filler = Array.from({ length: 40 }, (_, i) => candidate(`f${i}`, { role: 1, spot: gridSpot(i + 2) }));
    const all = [near, far, ...filler];
    const lucky = serendipityLabels(all);
    const shown = choose(all, { budget: 1000 });
    expect(shown.has("near")).toBe(true);
    expect(shown.has("far")).toBe(lucky.has("far"));
  });

  it("labels a candidate with no role at every zoom, ranked with the Hubs", () => {
    const shown = choose([candidate("fold-hub", { role: null, zoom: 0.1, spot: gridSpot(0) })]);
    expect([...shown]).toEqual(["fold-hub"]);
    // Level with a Hub (the links decide), ahead of a Map of maps with more links.
    expect(compareLabelRank({ id: "b", depth: null, degree: 9, role: null }, { id: "a", depth: null, degree: 0, role: 5 })).toBeLessThan(0);
    expect(compareLabelRank({ id: "b", depth: null, degree: 0, role: null }, { id: "a", depth: null, degree: 9, role: 5 })).toBeGreaterThan(0);
    expect(compareLabelRank({ id: "b", depth: null, degree: 0, role: null }, { id: "a", depth: null, degree: 9, role: 4 })).toBeLessThan(0);
  });

  it("ranks a higher role first, before depth and links", () => {
    const hub = { id: "z", depth: 3, degree: 0, role: 5 };
    const map = { id: "a", depth: 0, degree: 99, role: 3 };
    expect(compareLabelRank(hub, map)).toBeLessThan(0);
    // Within the budget, the Hubs win the slots.
    const all = byRole(8, 20);
    expect(sorted(choose(all, { budget: 8 }))).toEqual(sorted(all.filter((c) => c.role === 5).map((c) => c.id)));
  });

  describe("hysteresis at a zoom step", () => {
    // Role 4 steps in at 1.25x; a shown one stays down to 1.25 / 1.15 ≈ 1.087x.
    const subjectOf = (all: LabelCandidate[]) => all.find((c) => c.role === 4 && !serendipityLabels(all).has(c.id))!;

    it("keeps a shown label just below its role's step, but does not admit a new one there", () => {
      const all = byRole(16, 1.2);
      const subject = subjectOf(all);
      expect(choose(all, { budget: 1000 }).has(subject.id)).toBe(false);
      expect(choose(all, { budget: 1000, previous: new Set([subject.id]) }).has(subject.id)).toBe(true);
    });

    it("drops a shown label once the zoom falls well below its role's step", () => {
      const all = byRole(16, 1);
      const subject = subjectOf(all);
      expect(choose(all, { budget: 1000, previous: new Set([subject.id]) }).has(subject.id)).toBe(false);
    });

    it("gives the same answer frame after frame at a zoom on a step", () => {
      const all = byRole(16, 1.25);
      const first = choose(all, { budget: 1000 });
      expect(choose(all, { budget: 1000, previous: first })).toEqual(first);
    });
  });

  describe("serendipity", () => {
    it(`labels ${LABEL_SERENDIPITY} lower-role labels zoomed out, beside the Hubs`, () => {
      const all = byRole(16, 1);
      const shown = choose(all, { budget: 1000 });
      const low = [...shown].filter((id) => roleOf(id) < 5);
      expect(low).toHaveLength(LABEL_SERENDIPITY);
      expect(sorted(low)).toEqual(sorted(serendipityLabels(all)));
      expect([...shown].filter((id) => roleOf(id) === 5)).toHaveLength(16);
    });

    it("picks the same labels at every zoom, frame after frame, whatever the candidates' order", () => {
      const at = (zoom: number) => sorted(serendipityLabels(byRole(16, zoom)));
      const picked = at(1);
      expect(at(1.3)).toEqual(picked);
      expect(at(3)).toEqual(picked);
      expect(sorted(serendipityLabels([...byRole(16)].reverse()))).toEqual(picked);
      // The camera moved: the spots change, the pick does not.
      expect(sorted(serendipityLabels(byRole(16).map((c) => ({ ...c, spot: { kind: "pending" } }))))).toEqual(picked);
    });

    it("never picks a Hub, a pinned label or one with no role", () => {
      const all = [
        ...byRole(4),
        candidate("pinned", { role: 1, pinned: true }),
        candidate("none", { role: null }),
      ];
      const lucky = serendipityLabels(all);
      expect(lucky.size).toBe(12);
      for (const id of lucky) expect(id).toMatch(/^r[1-4]-/);
    });

    it("ranks after every admitted label, so it never takes an admitted one's slot", () => {
      const all = byRole(16, 1);
      const shown = choose(all, { budget: 16 });
      expect([...shown].every((id) => roleOf(id) === 5)).toBe(true);
    });
  });

  describe("pinned labels are unchanged", () => {
    it("shows a pinned label of the lowest role zoomed far out, outside the budget", () => {
      const all = [...byRole(4, 0.1), candidate("hovered", { role: 1, zoom: 0.1, pinned: true, spot: gridSpot(30) })];
      const shown = choose(all, { budget: 0 });
      expect([...shown]).toEqual(["hovered"]);
    });

    it("shows the same pinned labels at every zoom", () => {
      const pinnedAt = (zoom: number) =>
        sorted(
          [...choose([...byRole(16, zoom), candidate("path", { role: 2, zoom, pinned: true, spot: gridSpot(90) })])].filter(
            (id) => id === "path",
          ),
        );
      for (const zoom of [0.1, 1, 2.2, 9]) expect(pinnedAt(zoom)).toEqual(["path"]);
    });
  });
});
