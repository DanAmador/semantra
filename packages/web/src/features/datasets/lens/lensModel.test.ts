import { describe, expect, it } from "vitest";

import {
  LENS_MARGIN,
  TERRITORY_PAD,
  followRenames,
  lensArrowId,
  lensEmphasis,
  lensFoldId,
  lensKindKey,
  lensLayout,
  lensMembers,
  readLensArrowId,
  resolveLensFocus,
  type LensInput,
  type LensKind,
  type LensLayout,
  type LensRenames,
} from "./lensModel";

const ENGINE = {
  sourceId: "imported-engine",
  name: "Engine",
  tone: "#6b8f5e",
  meanings: { contains: "containment", interference: "unknown" },
} as const;
const WIKIDATA = { sourceId: "wd-1", name: "Wikidata", tone: "#5d7fa6", meanings: {} } as const;

const node = (id: string, sourceId: string, kind: string) => ({ id, sourceId, kind });
const link = (source: string, target: string, relation: string) => ({ source, target, relation });

/** An engine (a Part group, four Parts, a node with no kind) and two Wikidata materials. */
const baseInput = (overrides: Partial<LensInput> = {}): LensInput => ({
  nodes: [
    node("g1", ENGINE.sourceId, "Part group"),
    node("p1", ENGINE.sourceId, "Part"),
    node("p2", ENGINE.sourceId, "Part"),
    node("p3", ENGINE.sourceId, "Part"),
    node("p4", ENGINE.sourceId, "Part"),
    node("x1", ENGINE.sourceId, ""),
    node("w1", WIKIDATA.sourceId, "material"),
    node("w2", WIKIDATA.sourceId, "material"),
  ],
  links: [
    link("g1", "p1", "contains"),
    link("g1", "p2", "contains"),
    link("p1", "p2", "interference"),
    link("p2", "p3", "interference"),
    link("p3", "p1", "interference"),
    link("w1", "w2", "subclass of"),
    link("p4", "w1", "made of"),
    // An end that is not in the Scene is left out.
    link("p1", "gone", "interference"),
  ],
  datasets: [ENGINE, WIKIDATA],
  width: 1200,
  height: 800,
  ...overrides,
});

const kindsOf = (layout: ReturnType<typeof lensLayout>, sourceId: string): LensKind[] =>
  layout.datasets.find((dataset) => dataset.sourceId === sourceId)?.kinds ?? [];

const kindNamed = (layout: ReturnType<typeof lensLayout>, sourceId: string, key: string): LensKind => {
  const kind = kindsOf(layout, sourceId).find((candidate) => candidate.key === key);
  if (!kind) throw new Error(`no kind ${key}`);
  return kind;
};

const MARGIN = LENS_MARGIN;

const allKinds = (layout: LensLayout): LensKind[] => layout.datasets.flatMap((dataset) => dataset.kinds);

/** No two circles overlap. */
const expectApart = (kinds: readonly LensKind[]) => {
  for (let i = 0; i < kinds.length; i += 1) {
    for (let j = i + 1; j < kinds.length; j += 1) {
      const a = kinds[i]!;
      const b = kinds[j]!;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
    }
  }
};

describe("lensLayout (#159)", () => {
  it("gives each Dataset one circle per kind, most nodes first, sized by count", () => {
    const layout = lensLayout(baseInput());

    expect(layout.datasets.map((dataset) => [dataset.sourceId, dataset.name, dataset.tone])).toEqual([
      [ENGINE.sourceId, "Engine", "#6b8f5e"],
      [WIKIDATA.sourceId, "Wikidata", "#5d7fa6"],
    ]);
    expect(kindsOf(layout, ENGINE.sourceId).map((kind) => [kind.key, kind.name, kind.count])).toEqual([
      ["Part", "Part", 4],
      // Nodes without a kind are the kind "", named in plain words.
      ["", "No kind", 1],
      ["Part group", "Part group", 1],
    ]);
    expect(kindsOf(layout, WIKIDATA.sourceId).map((kind) => [kind.key, kind.count])).toEqual([["material", 2]]);

    // 12 + 28 * sqrt(count / maxCount), with the largest kind in the Scene (4) as maxCount.
    expect(kindNamed(layout, ENGINE.sourceId, "Part").r).toBeCloseTo(40);
    expect(kindNamed(layout, ENGINE.sourceId, "Part group").r).toBeCloseTo(12 + 28 * Math.sqrt(1 / 4));
    expect(kindNamed(layout, WIKIDATA.sourceId, "material").r).toBeCloseTo(12 + 28 * Math.sqrt(2 / 4));
  });

  it("leaves out a Dataset with no nodes in the Scene", () => {
    const layout = lensLayout(
      baseInput({ datasets: [ENGINE, WIKIDATA, { sourceId: "empty", name: "Empty", tone: "#8a6ea0", meanings: {} }] }),
    );
    expect(layout.datasets.map((dataset) => dataset.sourceId)).toEqual([ENGINE.sourceId, WIKIDATA.sourceId]);
  });

  it("starts from the arrangement of each kind's nodes on screen, fitted to fill the map, and keeps it", () => {
    const screen = new Map([
      ["g1", { x: 700, y: 150 }],
      ["p1", { x: 180, y: 200 }],
      ["p2", { x: 220, y: 240 }],
      ["p3", { x: 200, y: 160 }],
      ["p4", { x: 200, y: 200 }],
      ["x1", { x: 1000, y: 650 }],
      ["w1", { x: 500, y: 560 }],
      ["w2", { x: 540, y: 600 }],
    ]);
    const layout = lensLayout(baseInput({ screen }));

    // Centroids: Part (200, 200), Part group (700, 150), no kind (1000, 650), material (520, 580).
    const part = kindNamed(layout, ENGINE.sourceId, "Part");
    const group = kindNamed(layout, ENGINE.sourceId, "Part group");
    const none = kindNamed(layout, ENGINE.sourceId, "");
    const material = kindNamed(layout, WIKIDATA.sourceId, "material");
    // The same order across and down as on screen.
    expect(part.x).toBeLessThan(material.x);
    expect(material.x).toBeLessThan(group.x);
    expect(group.x).toBeLessThan(none.x);
    expect(group.y).toBeLessThan(part.y);
    expect(part.y).toBeLessThan(material.y);
    expect(material.y).toBeLessThan(none.y);
    // It fills the map, whatever size the nodes were on screen, and keeps inside it.
    expect(none.x - part.x).toBeGreaterThan(0.7 * 1200);
    expect(none.y - group.y).toBeGreaterThan(0.6 * 800);
    for (const kind of allKinds(layout)) {
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(MARGIN - 1e-6);
      expect(kind.x + kind.r).toBeLessThanOrEqual(1200 - MARGIN + 1e-6);
      expect(kind.y - kind.r).toBeGreaterThanOrEqual(MARGIN - 1e-6);
      expect(kind.y + kind.r).toBeLessThanOrEqual(800 - MARGIN + 1e-6);
    }

    // The same arrangement a tenth the size on screen (zoomed far out) gives the same map.
    const small = new Map(Array.from(screen, ([id, at]) => [id, { x: 50 + at.x / 10, y: 30 + at.y / 10 }]));
    const again = lensLayout(baseInput({ screen: small }));
    for (const kind of allKinds(layout)) {
      const twin = kindNamed(again, kind.sourceId, kind.key);
      expect(twin.x).toBeCloseTo(kind.x);
      expect(twin.y).toBeCloseTo(kind.y);
    }
  });

  it("spreads kinds crowded on one spot across the room around them", () => {
    const screen = new Map(baseInput().nodes.map((entry) => [entry.id, { x: 600, y: 400 }]));
    const kinds = allKinds(lensLayout(baseInput({ screen })));
    const xs = kinds.map((kind) => kind.x);
    const ys = kinds.map((kind) => kind.y);
    // Not a tight knot in the middle: they reach well out across the 1200 by 800 map.
    expect(Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(600);
    expectApart(kinds);
  });

  it("keeps a moved kind where it was put, and settles the others clear of it", () => {
    const screen = new Map(baseInput().nodes.map((entry, index) => [entry.id, { x: 100 + index * 120, y: 400 }]));
    const put = { x: 600, y: 400 };
    const pins = new Map([[lensKindKey({ sourceId: ENGINE.sourceId, key: "Part" }), put]]);
    const layout = lensLayout(baseInput({ screen, pins }));
    const part = kindNamed(layout, ENGINE.sourceId, "Part");
    expect({ x: part.x, y: part.y }).toEqual(put);
    expectApart(allKinds(layout));
    expect(lensLayout(baseInput({ screen, pins }))).toEqual(layout);

    // Put past the edge, it stays inside the map.
    const edge = lensLayout(baseInput({ screen, pins: new Map([[lensKindKey(part), { x: 5000, y: -40 }]]) }));
    const clamped = kindNamed(edge, ENGINE.sourceId, "Part");
    expect(clamped.x + clamped.r).toBeLessThanOrEqual(1200 - MARGIN);
    expect(clamped.y - clamped.r).toBeGreaterThanOrEqual(MARGIN);
  });

  it("pushes overlapping circles apart and keeps them inside the lens, 16 px from its edges", () => {
    // Every node on one spot, near a corner.
    const screen = new Map(baseInput().nodes.map((entry) => [entry.id, { x: 10, y: 10 }]));
    const layout = lensLayout(baseInput({ screen, width: 900, height: 600 }));
    const kinds = layout.datasets.flatMap((dataset) => dataset.kinds);
    expect(kinds).toHaveLength(4);

    for (let i = 0; i < kinds.length; i += 1) {
      const a = kinds[i]!;
      expect(a.x - a.r).toBeGreaterThanOrEqual(MARGIN - 1e-6);
      expect(a.y - a.r).toBeGreaterThanOrEqual(MARGIN - 1e-6);
      expect(a.x + a.r).toBeLessThanOrEqual(900 - MARGIN + 1e-6);
      expect(a.y + a.r).toBeLessThanOrEqual(600 - MARGIN + 1e-6);
      for (let j = i + 1; j < kinds.length; j += 1) {
        const b = kinds[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
      }
    }
  });

  it("packs each Dataset's kinds in a row across the width when no screen positions are known", () => {
    const layout = lensLayout(baseInput());
    const engineKinds = kindsOf(layout, ENGINE.sourceId);
    const material = kindNamed(layout, WIKIDATA.sourceId, "material");
    // Datasets side by side, in their order: the engine's kinds left of Wikidata's.
    for (const kind of engineKinds) expect(kind.x).toBeLessThan(material.x);
    for (const kind of [...engineKinds, material]) {
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(MARGIN);
      expect(kind.x + kind.r).toBeLessThanOrEqual(1200 - MARGIN);
    }
  });

  it("gives the same layout for the same input", () => {
    const screen = new Map(baseInput().nodes.map((entry, index) => [entry.id, { x: 300 + (index % 2), y: 300 }]));
    expect(lensLayout(baseInput({ screen }))).toEqual(lensLayout(baseInput({ screen })));
    expect(lensLayout(baseInput())).toEqual(lensLayout(baseInput()));
  });

  it("draws one arrow per relation and pair of kinds, counting its links", () => {
    const { arrows } = lensLayout(baseInput());
    const contains = arrows.find((arrow) => arrow.relation === "contains");
    expect(contains).toMatchObject({
      from: { sourceId: ENGINE.sourceId, key: "Part group" },
      to: { sourceId: ENGINE.sourceId, key: "Part" },
      count: 2,
      meaning: "containment",
    });
    expect(contains?.id).toBe(
      lensArrowId("contains", { sourceId: ENGINE.sourceId, key: "Part group" }, { sourceId: ENGINE.sourceId, key: "Part" }),
    );
    // Three interference links between Parts, the one to a node outside the Scene left out.
    expect(arrows.filter((arrow) => arrow.relation === "interference")).toEqual([
      expect.objectContaining({ count: 3, meaning: "unknown", from: { sourceId: ENGINE.sourceId, key: "Part" } }),
    ]);
    expect(arrows.every((arrow) => arrow.folded === undefined)).toBe(true);
  });

  it("draws a link between two Datasets' nodes as an arrow across their territories", () => {
    const { arrows } = lensLayout(baseInput());
    expect(arrows.find((arrow) => arrow.relation === "made of")).toMatchObject({
      from: { sourceId: ENGINE.sourceId, key: "Part" },
      to: { sourceId: WIKIDATA.sourceId, key: "material" },
      count: 1,
    });
  });

  it("reads a relation's meaning from its Dataset's Blueprint, and 'unknown' without one", () => {
    const { arrows } = lensLayout(baseInput());
    expect(arrows.find((arrow) => arrow.relation === "contains")?.meaning).toBe("containment");
    // Wikidata has no Blueprint.
    expect(arrows.find((arrow) => arrow.relation === "subclass of")?.meaning).toBe("unknown");
    // Not in the engine's Blueprint either.
    expect(arrows.find((arrow) => arrow.relation === "made of")?.meaning).toBe("unknown");
  });

  it("keeps two relations from a kind to itself apart, and folds three into one loop", () => {
    const two = lensLayout(baseInput({ links: [...baseInput().links, link("p1", "p3", "clearance")] }));
    const partToPart = (layout: ReturnType<typeof lensLayout>) =>
      layout.arrows.filter((arrow) => arrow.from.key === "Part" && arrow.to.key === "Part");
    expect(partToPart(two).map((arrow) => arrow.relation).sort()).toEqual(["clearance", "interference"]);

    const three = lensLayout(
      baseInput({
        links: [...baseInput().links, link("p1", "p3", "clearance"), link("p2", "p4", "physical_contact"), link("p3", "p4", "physical_contact")],
      }),
    );
    const [fold, ...rest] = partToPart(three);
    expect(rest).toEqual([]);
    expect(fold).toMatchObject({
      id: lensFoldId({ sourceId: ENGINE.sourceId, key: "Part" }),
      relation: "",
      folded: 3,
      count: 6,
      meaning: "unknown",
    });
    // The loop keeps the relations it stands for, most links first.
    expect(fold?.folds?.map((arrow) => [arrow.relation, arrow.count])).toEqual([
      ["interference", 3],
      ["physical_contact", 2],
      ["clearance", 1],
    ]);
  });

  it("reads an arrow's id back into its relation and kinds", () => {
    const from = { sourceId: "a:b", key: "Part: \"x\"" };
    const to = { sourceId: "c", key: "" };
    expect(readLensArrowId(lensArrowId("made of", from, to))).toEqual({ type: "relation", relation: "made of", from, to });
    expect(readLensArrowId(lensFoldId(from))).toEqual({ type: "fold", kind: from });
    expect(readLensArrowId("Part")).toBeNull();
  });
  it("lays the map out inside the free frame, clear of the chrome, not across the whole lens", () => {
    // The nodes sit under the card (top left) and the bottom row's chrome.
    const screen = new Map(
      baseInput().nodes.map((entry, index) => [entry.id, index % 2 === 0 ? { x: 40, y: 40 } : { x: 600, y: 780 }]),
    );
    const frame = { x: 200, y: 120, width: 700, height: 520 };
    const layout = lensLayout(baseInput({ screen, frame }));

    expect(layout.frame).toEqual({ x: 216, y: 136, width: 668, height: 488 });
    for (const kind of allKinds(layout)) {
      const pad = TERRITORY_PAD * layout.scale;
      // The circle inside the frame's margin, and its territory inside the frame.
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(216 - 1e-6);
      expect(kind.x + kind.r).toBeLessThanOrEqual(884 + 1e-6);
      expect(kind.y - kind.r).toBeGreaterThanOrEqual(136 - 1e-6);
      expect(kind.y + kind.r).toBeLessThanOrEqual(624 + 1e-6);
      expect(kind.x - kind.r - pad).toBeGreaterThanOrEqual(200 - 1e-6);
      expect(kind.y + kind.r + pad).toBeLessThanOrEqual(640 + 1e-6);
    }
    expectApart(allKinds(layout));
  });

  it("scales the whole map down to fit a small frame instead of pressing circles against its edges", () => {
    const roomy = lensLayout(baseInput());
    const small = lensLayout(baseInput({ frame: { x: 0, y: 0, width: 400, height: 280 } }));
    expect(roomy.scale).toBe(1);
    expect(small.scale).toBeLessThan(1);
    expect(small.scale).toBeGreaterThanOrEqual(0.5);
    // Circles shrink with the map, never below a finger's width.
    const part = kindNamed(small, ENGINE.sourceId, "Part");
    expect(part.r).toBeCloseTo(Math.max(12, 40 * small.scale));
    for (const kind of allKinds(small)) {
      expect(kind.r).toBeGreaterThanOrEqual(12);
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(MARGIN - 1e-6);
      expect(kind.x + kind.r).toBeLessThanOrEqual(400 - MARGIN + 1e-6);
      expect(kind.y + kind.r).toBeLessThanOrEqual(280 - MARGIN + 1e-6);
    }
    expectApart(allKinds(small));
  });

  it("keeps each Dataset a territory of its own when their nodes share one spot on screen", () => {
    const screen = new Map(baseInput().nodes.map((entry) => [entry.id, { x: 600, y: 400 }]));
    const layout = lensLayout(baseInput({ screen }));
    const engine = kindsOf(layout, ENGINE.sourceId);
    const wikidata = kindsOf(layout, WIKIDATA.sourceId);
    const pad = TERRITORY_PAD * layout.scale;
    for (const a of engine) {
      for (const b of wikidata) {
        // Their padded circles, the territories, don't meet.
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 2 * pad);
      }
    }
    expect(lensLayout(baseInput({ screen }))).toEqual(layout);
  });

  it("finds what the dock is on after a re-read swaps an arrow's ends, and says when it is gone", () => {
    const before = lensLayout(baseInput());
    const madeOf = before.arrows.find((arrow) => arrow.relation === "made of")!;
    const focus = { sourceId: madeOf.from.sourceId, type: "relation", key: madeOf.id } as const;
    expect(resolveLensFocus(before, focus)).toMatchObject({ type: "relation", focus, arrow: { id: madeOf.id } });

    // "made of" becomes contains, read from Wikidata's material to the engine's Part: new ends, new id.
    const after = lensLayout(
      baseInput({
        links: baseInput().links.map((entry) => (entry.relation === "made of" ? link("w1", "p4", "made of") : entry)),
        datasets: [ENGINE, { ...WIKIDATA, meanings: { "made of": "containment" } }],
      }),
    );
    const moved = after.arrows.find((arrow) => arrow.relation === "made of")!;
    expect(moved.id).not.toBe(madeOf.id);
    expect(resolveLensFocus(after, focus)).toEqual({
      type: "relation",
      focus: { sourceId: WIKIDATA.sourceId, type: "relation", key: moved.id },
      arrow: moved,
    });

    // Gone: no such relation any more, no such kind.
    const without = lensLayout(baseInput({ links: baseInput().links.filter((entry) => entry.relation !== "made of") }));
    expect(resolveLensFocus(without, focus)).toBeNull();
    expect(resolveLensFocus(without, { sourceId: ENGINE.sourceId, type: "kind", key: "Bolt" })).toBeNull();
    expect(resolveLensFocus(without, { sourceId: ENGINE.sourceId, type: "kind", key: "Part" })).toMatchObject({
      type: "kind",
      kind: { key: "Part", count: 4 },
    });
  });

  it("reads a relation carrying hundreds of thousands of links in linear time", () => {
    // A monorepo's Graphify file: tens of thousands of "calls" between two kinds. Each arrow's
    // link list used to be copied whole for every link it gained, so opening the Blueprint on
    // 96k links took seconds; 200k links on one arrow took minutes.
    const count = 200_000;
    const nodes = Array.from({ length: 2_000 }, (_, i) => node(`n${i}`, ENGINE.sourceId, i % 2 ? "Part" : "Part group"));
    const links = Array.from({ length: count }, (_, i) => ({ ...link(`n${i % 2_000}`, `n${(i * 7 + 1) % 2_000}`, "calls"), key: `k${i}` }));
    const start = performance.now();
    const members = lensMembers({ nodes, links, datasets: [ENGINE] });
    const elapsed = performance.now() - start;
    const total = [...members.arrows.values()].reduce((sum, arrow) => sum + arrow.linkKeys.length, 0);
    expect(total).toBe(count);
    expect(elapsed).toBeLessThan(2_000);
  });

  it("says which of the Scene's nodes and links each kind and arrow stands for", () => {
    const input = baseInput({
      links: [
        ...baseInput().links.map((entry, index) => ({ ...entry, key: `e${index}` })),
        { source: "p1", target: "p3", relation: "clearance", key: "c1" },
        { source: "p2", target: "p4", relation: "physical_contact", key: "c2" },
      ],
    });
    const members = lensMembers(input);
    expect(members.kinds.get(lensKindKey({ sourceId: ENGINE.sourceId, key: "Part" }))).toEqual(["p1", "p2", "p3", "p4"]);
    expect(members.kinds.get(lensKindKey({ sourceId: WIKIDATA.sourceId, key: "material" }))).toEqual(["w1", "w2"]);

    const madeOf = lensArrowId("made of", { sourceId: ENGINE.sourceId, key: "Part" }, { sourceId: WIKIDATA.sourceId, key: "material" });
    expect(members.arrows.get(madeOf)).toEqual({ nodeIds: ["p4", "w1"], linkKeys: ["e6"] });
    // Three relations from Part to itself fold into one loop, which stands for all their links;
    // each relation in it keeps its own.
    const fold = members.arrows.get(lensFoldId({ sourceId: ENGINE.sourceId, key: "Part" }));
    expect(fold?.linkKeys.sort()).toEqual(["c1", "c2", "e2", "e3", "e4"]);
    const part = { sourceId: ENGINE.sourceId, key: "Part" };
    expect(members.arrows.get(lensArrowId("clearance", part, part))).toEqual({ nodeIds: ["p1", "p3"], linkKeys: ["c1"] });
  });

  it("lights a kind with its arrows and the kinds at their other ends, or an arrow with its two kinds", () => {
    const layout = lensLayout(baseInput());
    const part = { sourceId: ENGINE.sourceId, key: "Part" };
    const group = { sourceId: ENGINE.sourceId, key: "Part group" };
    const material = { sourceId: WIKIDATA.sourceId, key: "material" };
    const lit = lensEmphasis(layout, { sourceId: ENGINE.sourceId, type: "kind", key: "Part" });
    expect([...(lit?.kinds ?? [])].sort()).toEqual([lensKindKey(part), lensKindKey(group), lensKindKey(material)].sort());
    expect([...(lit?.arrows ?? [])].sort()).toEqual(
      [
        lensArrowId("contains", group, part),
        lensArrowId("interference", part, part),
        lensArrowId("made of", part, material),
      ].sort(),
    );

    const madeOf = lensArrowId("made of", part, material);
    const arrow = lensEmphasis(layout, { sourceId: ENGINE.sourceId, type: "relation", key: madeOf });
    expect(arrow).toEqual({ kinds: new Set([lensKindKey(part), lensKindKey(material)]), arrows: new Set([madeOf]) });

    expect(lensEmphasis(layout, null)).toBeNull();
    expect(lensEmphasis(layout, { sourceId: ENGINE.sourceId, type: "kind", key: "Bolt" })).toBeNull();
  });
});

describe("followRenames (#159 live check, Oct 1)", () => {
  const source = "imported-engine";
  const none: LensRenames = { kinds: [], relations: [] };
  const part: LensRenames = { kinds: [{ kind: "Part", rename: "Component", roles: {} }], relations: [] };
  const piece: LensRenames = { kinds: [{ kind: "Part", rename: "Piece", roles: {} }], relations: [] };
  const overlaps: LensRenames = { kinds: [], relations: [{ relation: "interference", rename: "overlaps" }] };
  const kind = (key: string) => ({ sourceId: source, type: "kind" as const, key });
  const ref = (key: string, sourceId = source) => ({ sourceId, key });

  it("follows a kind to the name a correction gives it, again, and back when it is reset", () => {
    expect(followRenames(kind("Part"), none, part)).toEqual(kind("Component"));
    expect(followRenames(kind("Component"), part, piece)).toEqual(kind("Piece"));
    expect(followRenames(kind("Piece"), piece, none)).toEqual(kind("Part"));
  });

  it("follows the kinds an arrow or a fold names, and a renamed relation", () => {
    const interference = { sourceId: source, type: "relation" as const, key: lensArrowId("interference", ref("Part"), ref("Part group")) };
    expect(followRenames(interference, none, part).key).toBe(lensArrowId("interference", ref("Component"), ref("Part group")));
    expect(followRenames(interference, none, overlaps).key).toBe(lensArrowId("overlaps", ref("Part"), ref("Part group")));
    const fold = { sourceId: source, type: "relation" as const, key: lensFoldId(ref("Part")) };
    expect(followRenames(fold, none, part).key).toBe(lensFoldId(ref("Component")));
  });

  it("leaves another Dataset's kind at an arrow's end as it is", () => {
    const across = { sourceId: source, type: "relation" as const, key: lensArrowId("made of", ref("Part"), ref("Part", "wd-1")) };
    expect(followRenames(across, none, part).key).toBe(lensArrowId("made of", ref("Component"), ref("Part", "wd-1")));
  });

  it("gives the same focus back when nothing it names was renamed, or the renames are unknown", () => {
    const focus = kind("Part group");
    expect(followRenames(focus, none, part)).toBe(focus);
    expect(followRenames(kind("Part"), undefined, part)).toEqual(kind("Part"));
    expect(followRenames(kind("Part"), part, part)).toEqual(kind("Part"));
  });
});
