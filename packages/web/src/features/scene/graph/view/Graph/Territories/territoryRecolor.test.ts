import { describe, expect, it, vi } from "vitest";

import { assignTerritoryHues, territoryColorHex, territoryShadeHex, unionAdjacency } from "./territoryColors";
import {
  TerritoryRecolorer,
  rememberedHueColors,
  snapshotForRecolor,
  type RecolorSource,
  type SliceDeadline,
  type SliceScheduler,
} from "./territoryRecolor";
import { buildSpatialAdjacency } from "./territorySpatial";

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * 5,000 nodes of 73 groups interleaved at random in a cube, about 100
 * neighbours within twice the reach: the dense "mosaic" shape that cost
 * 34 to 79 ms synchronously before this change.
 */
const denseSource = (seed = 7): RecolorSource => {
  const random = rng(seed);
  const count = 5000;
  const groupCount = 73;
  const positions = new Float32Array(count * 4);
  const slotGroups = new Float32Array(count);
  for (let slot = 0; slot < count; slot += 1) {
    positions.set([random() * 1000, random() * 1000, random() * 1000, 1], slot * 4);
    slotGroups[slot] = Math.floor(random() * groupCount);
  }
  const groupKeys = Array.from({ length: groupCount }, (_unused, g) => `c:|${g}`);
  const graphAdjacency = Array.from({ length: groupCount }, (_unused, g) =>
    g + 1 < groupCount && g % 5 === 0 ? [g + 1] : [],
  );
  graphAdjacency.forEach((neighbours, g) => neighbours.forEach((n) => graphAdjacency[n]!.push(g)));
  return {
    positions,
    slotGroups,
    slotCount: count,
    radius: 85,
    groupKeys,
    graphAdjacency,
    previousHueByKey: new Map([["c:|0", 3]]),
  };
};

/** A scheduler the test drives by hand; each slice gets a deadline with no time left after one chunk. */
const manualScheduler = () => {
  const queue: Array<(deadline: SliceDeadline) => void> = [];
  const scheduler: SliceScheduler = (slice) => {
    queue.push(slice);
    return () => {
      const index = queue.indexOf(slice);
      if (index >= 0) queue.splice(index, 1);
    };
  };
  const tightDeadline = (): SliceDeadline => {
    let calls = 0;
    return { timeRemaining: () => (calls++ === 0 ? 5 : 0) };
  };
  const runOne = () => queue.shift()?.(tightDeadline());
  const drain = () => {
    let slices = 0;
    while (queue.length > 0) {
      runOne();
      slices += 1;
    }
    return slices;
  };
  return { scheduler, queue, runOne, drain };
};

const synchronousHues = (source: RecolorSource) =>
  assignTerritoryHues(
    unionAdjacency(
      source.graphAdjacency,
      buildSpatialAdjacency({
        positions: source.positions,
        slotGroups: source.slotGroups,
        slotCount: source.slotCount,
        groupCount: source.groupKeys.length,
        radius: source.radius,
      }),
    ),
    source.groupKeys.map((key) => source.previousHueByKey.get(key)),
  );

describe("TerritoryRecolorer: spatial recolouring off the render frame", () => {
  it("does no adjacency or colouring work on the calling frame (5,000 dense nodes, well under 4 ms)", () => {
    const { scheduler, queue } = manualScheduler();
    const onResult = vi.fn();
    const recolorer = new TerritoryRecolorer({ scheduler, onResult });
    const source = denseSource();

    const started = performance.now();
    recolorer.request(snapshotForRecolor(source));
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(4);
    expect(queue).toHaveLength(1);
    expect(recolorer.take()).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
  });

  it("spreads a dense scene over several short slices", () => {
    const { scheduler, drain } = manualScheduler();
    const recolorer = new TerritoryRecolorer({ scheduler });
    recolorer.request(snapshotForRecolor(denseSource()));
    expect(drain()).toBeGreaterThan(3);
    expect(recolorer.take()).not.toBeNull();
  });

  it("ends with exactly the hues the synchronous path gives", () => {
    const { scheduler, drain } = manualScheduler();
    const onResult = vi.fn();
    const recolorer = new TerritoryRecolorer({ scheduler, onResult });
    const source = denseSource();
    recolorer.request(snapshotForRecolor(source));
    drain();

    const result = recolorer.take();
    const expected = synchronousHues(source);
    expect(result?.hues).toEqual(expected);
    expect(result?.colors).toEqual(expected.map(territoryColorHex));
    expect([...(result?.hueByKey ?? new Map()).entries()]).toEqual(
      source.groupKeys.map((key, group) => [key, expected[group]]),
    );
    expect(onResult).toHaveBeenCalledTimes(1);
    // Taken once: nothing left over.
    expect(recolorer.take()).toBeNull();
  });

  it("a second trigger during an in-flight recolour cancels it: one result, the newest", () => {
    const { scheduler, runOne, drain } = manualScheduler();
    const onResult = vi.fn();
    const recolorer = new TerritoryRecolorer({ scheduler, onResult });
    const first = denseSource(1);
    const second = { ...denseSource(2), radius: 60 };

    recolorer.request(snapshotForRecolor(first));
    runOne();
    expect(recolorer.take()).toBeNull();
    recolorer.request(snapshotForRecolor(second));
    drain();

    expect(onResult).toHaveBeenCalledTimes(1);
    const result = recolorer.take();
    expect(result?.hues).toEqual(synchronousHues(second));
    expect(recolorer.take()).toBeNull();
  });

  it("snapshots the inputs, so a layout that moves on does not change a recolour already asked for", () => {
    const { scheduler, drain } = manualScheduler();
    const recolorer = new TerritoryRecolorer({ scheduler });
    const source = denseSource();
    const expected = synchronousHues(source);
    recolorer.request(snapshotForRecolor(source));
    // The live pool keeps moving after the request.
    source.positions.fill(0);
    source.slotGroups.fill(0);
    drain();
    expect(recolorer.take()?.hues).toEqual(expected);
  });

  it("cancel() drops in-flight work", () => {
    const { scheduler, queue, runOne } = manualScheduler();
    const onResult = vi.fn();
    const recolorer = new TerritoryRecolorer({ scheduler, onResult });
    recolorer.request(snapshotForRecolor(denseSource()));
    runOne();
    recolorer.cancel();
    expect(queue).toHaveLength(0);
    expect(recolorer.take()).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
  });
});

describe("TerritoryRecolorer: hue families for a nested Grouping", () => {
  /**
   * Three regions in two families: regions 0 and 2 belong to family A, region 1 to family B.
   * Region 1 sits right next to region 0 (spatial contact across families) and region 2 touches
   * region 0 (contact inside family A). No graph links at all.
   */
  const nestedSource = (): RecolorSource => {
    const positions = new Float32Array([0, 0, 0, 1, 10, 0, 0, 1, -10, 0, 0, 1]);
    const slotGroups = new Float32Array([0, 1, 2]);
    return {
      positions,
      slotGroups,
      slotCount: 3,
      radius: 20,
      groupKeys: ["f:A", "f:B"],
      graphAdjacency: [[], []],
      previousHueByKey: new Map(),
      unitOfGroup: [0, 1, 0],
      shadeOfGroup: [0, 0, 1],
    };
  };

  const run = (source: RecolorSource) => {
    const { scheduler, drain } = manualScheduler();
    const recolorer = new TerritoryRecolorer({ scheduler });
    recolorer.request(snapshotForRecolor(source));
    drain();
    return recolorer.take()!;
  };

  it("colours each family, and each region as a tint or shade of its family's hue", () => {
    const result = run(nestedSource());
    expect(result.hues).toHaveLength(2);
    const [hueA, hueB] = result.hues as [number, number];
    expect(result.colors).toEqual([
      territoryColorHex(hueA),
      territoryColorHex(hueB),
      territoryShadeHex(territoryColorHex(hueA), 1),
    ]);
    expect(result.linearColors).toHaveLength(3);
  });

  it("keeps two families apart when their regions touch in space", () => {
    const result = run(nestedSource());
    expect(result.hues[0]).not.toBe(result.hues[1]);
  });

  it("remembers hues by family key", () => {
    const result = run({ ...nestedSource(), previousHueByKey: new Map([["f:B", 4]]) });
    expect(result.hueByKey.get("f:B")).toBe(4);
    expect([...result.hueByKey.keys()].sort()).toEqual(["f:A", "f:B"]);
  });

  it("shows remembered family hues on the frame the regions change, with their shades", () => {
    const colors = rememberedHueColors(["f:A", "f:B"], new Map([["f:A", 2], ["f:B", 5]]), [0, 1, 0], [0, 0, 1]);
    expect(colors).toEqual([
      territoryColorHex(2),
      territoryColorHex(5),
      territoryShadeHex(territoryColorHex(2), 1),
    ]);
  });
});
