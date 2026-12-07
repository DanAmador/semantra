import { describe, expect, it } from "vitest";

import { packGroupAnchors, packGroupDiscTargets, UNGROUPED_GROUP_ID } from "./groupAnchors";

const flat = (sizes: Record<string, number>) => {
  const membership = new Map<string, string[]>();
  for (const [group, size] of Object.entries(sizes)) {
    for (let i = 0; i < size; i += 1) membership.set(`${group}-${i}`, [group]);
  }
  return membership;
};

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("packGroupAnchors: where Force mode pulls each Group (#124 ruling)", () => {
  it("gives every member of a Group its Group's anchor, on the z = 0 plane", () => {
    const { anchorOfNode } = packGroupAnchors(flat({ a: 9, b: 4 }), 100);
    expect(anchorOfNode.get("a-0")).toEqual(anchorOfNode.get("a-8"));
    expect(anchorOfNode.get("a-0")).not.toEqual(anchorOfNode.get("b-0"));
    expect(anchorOfNode.get("a-0")!.z).toBe(0);
  });

  it("packs Groups as circles sized by their members, with no two overlapping, centred on the origin", () => {
    const sizes: Record<string, number> = {};
    for (let i = 0; i < 40; i += 1) sizes[`g${i}`] = 3 + ((i * 7) % 30);
    const { circles } = packGroupAnchors(flat(sizes), 100);
    const tops = circles.filter((circle) => circle.parentId === null);
    expect(tops).toHaveLength(40);
    for (let i = 0; i < tops.length; i += 1) {
      for (let j = i + 1; j < tops.length; j += 1) {
        expect(distance(tops[i]!, tops[j]!)).toBeGreaterThanOrEqual(tops[i]!.radius + tops[j]!.radius - 1e-6);
      }
    }
    const big = tops.find((circle) => circle.id === "g4")!; // 31 members
    const small = tops.find((circle) => circle.id === "g0")!; // 3 members
    expect(big.radius).toBeGreaterThan(small.radius);
    const weight = tops.reduce((sum, circle) => sum + circle.radius ** 2, 0);
    const cx = tops.reduce((sum, circle) => sum + circle.x * circle.radius ** 2, 0) / weight;
    const extent = Math.max(...tops.map((circle) => Math.hypot(circle.x, circle.y) + circle.radius));
    expect(Math.abs(cx)).toBeLessThan(0.02 * extent);
  });

  it("packs a nested Grouping's inner Groups inside their parent's circle", () => {
    const membership = new Map<string, string[]>();
    for (let i = 0; i < 12; i += 1) membership.set(`s${i}`, ["src", `src|${i % 3}`]);
    for (let i = 0; i < 8; i += 1) membership.set(`t${i}`, ["tests", `tests|${i % 2}`]);
    const { circles, anchorOfNode } = packGroupAnchors(membership, 100);
    const src = circles.find((circle) => circle.id === "src")!;
    const inner = circles.filter((circle) => circle.parentId === "src");
    expect(inner).toHaveLength(3);
    for (const circle of inner) {
      expect(distance(circle, src) + circle.radius).toBeLessThanOrEqual(src.radius + 1e-6);
    }
    const first = inner.find((circle) => circle.id === "src|0")!;
    expect(anchorOfNode.get("s0")).toEqual({ x: first.x, y: first.y, z: 0 });
  });

  it("is deterministic and scales with the spacing", () => {
    const membership = flat({ a: 20, b: 10, c: 5 });
    const one = packGroupAnchors(membership, 100);
    expect(packGroupAnchors(membership, 100)).toEqual(one);
    const double = packGroupAnchors(membership, 200);
    expect(double.anchorOfNode.get("b-0")!.x).toBeCloseTo(one.anchorOfNode.get("b-0")!.x * 2, 6);
  });

  it("stays cheap for many Groups", () => {
    const sizes: Record<string, number> = {};
    for (let i = 0; i < 600; i += 1) sizes[`g${i}`] = 3 + (i % 11);
    const membership = flat(sizes);
    const started = performance.now();
    const { circles } = packGroupAnchors(membership, 100);
    expect(performance.now() - started).toBeLessThan(250);
    expect(circles).toHaveLength(600);
  });
});

describe("packGroupDiscTargets: where the Cluster preset pulls each node by a Grouping (#116)", () => {
  it("gives each member its own spot inside its innermost Group's circle, on the z = 0 plane", () => {
    const membership = new Map<string, string[]>();
    for (let i = 0; i < 30; i += 1) membership.set(`s${i}`, ["src", `src|${i % 3}`]);
    for (let i = 0; i < 12; i += 1) membership.set(`t${i}`, ["tests"]);
    const targets = packGroupDiscTargets(membership, 100);
    const { circles } = packGroupAnchors(membership, 100);
    const circleOf = (id: string) => circles.find((circle) => circle.id === id && (circle.parentId !== null || id === "tests"))!;
    for (const [nodeId, path] of membership) {
      const target = targets.get(nodeId)!;
      const circle = circleOf(path.at(-1)!);
      expect(target.z).toBe(0);
      expect(distance(target, circle), nodeId).toBeLessThan(circle.radius);
    }
    // Every member has a spot of its own.
    const spots = new Set([...targets.values()].map((target) => `${target.x.toFixed(3)},${target.y.toFixed(3)}`));
    expect(spots.size).toBe(membership.size);
  });

  it("keeps Groups apart: a member is always nearer its own Group's centre than any other Group's disc", () => {
    const sizes: Record<string, number> = {};
    for (let i = 0; i < 25; i += 1) sizes[`g${i}`] = 3 + ((i * 7) % 40);
    const membership = flat(sizes);
    const targets = packGroupDiscTargets(membership, 100);
    const { circles } = packGroupAnchors(membership, 100);
    for (const [nodeId, path] of membership) {
      const target = targets.get(nodeId)!;
      for (const circle of circles) {
        if (circle.id === path[0]) continue;
        expect(distance(target, circle), `${nodeId} in ${circle.id}`).toBeGreaterThan(circle.radius);
      }
    }
  });

  it("packs the nodes in no Group as one more Group instead of piling them at the origin", () => {
    const membership = flat({ a: 20, b: 20 });
    const targets = packGroupDiscTargets(membership, 100, ["loose-1", "loose-2", "a-0"]);
    const withLoose = new Map([...membership, ["loose-1", [UNGROUPED_GROUP_ID]], ["loose-2", [UNGROUPED_GROUP_ID]]]);
    const { circles } = packGroupAnchors(withLoose, 100);
    const loose = circles.find((circle) => circle.id === UNGROUPED_GROUP_ID)!;
    expect(distance(targets.get("loose-1")!, loose)).toBeLessThan(loose.radius);
    // A node already in a Group keeps it.
    const a = circles.find((circle) => circle.id === "a")!;
    expect(distance(targets.get("a-0")!, a)).toBeLessThan(a.radius);
  });

  it("is deterministic, whatever the membership's order", () => {
    const membership = flat({ a: 9, b: 17, c: 4 });
    const reversed = new Map([...membership].reverse());
    expect(packGroupDiscTargets(reversed, 100)).toEqual(packGroupDiscTargets(membership, 100));
  });
});

describe("an ordered pack: an ordered Timeline's steps in reading order (ticket 128)", () => {
  /** Thirteen steps of uneven sizes, nested by two communities each. */
  const steps = Array.from({ length: 13 }, (_, k) => `s${k}`);
  const nested = () => {
    const membership = new Map<string, string[]>();
    steps.forEach((step, k) => {
      for (let i = 0; i < 2 + ((k * 5) % 9); i += 1) membership.set(`${step}-${i}`, [step, `${step}|c${i % 2}`]);
    });
    return membership;
  };
  const topsOf = (circles: { id: string; parentId: string | null; x: number; y: number; radius: number }[]) =>
    steps.map((step) => circles.find((circle) => circle.id === step && circle.parentId === null)!);

  it("lays the steps out left to right in rows of at most 6, top to bottom, with no overlaps", () => {
    const tops = topsOf(packGroupAnchors(nested(), 100, steps).circles);
    // Thirteen steps: three rows, balanced (5, 5, 3).
    const rows = [tops.slice(0, 5), tops.slice(5, 10), tops.slice(10)];
    for (const row of rows) {
      expect(new Set(row.map((circle) => circle.y.toFixed(6))).size).toBe(1);
      for (let k = 0; k + 1 < row.length; k += 1) expect(row[k]!.x).toBeLessThan(row[k + 1]!.x);
    }
    expect(rows[0]![0]!.y).toBeGreaterThan(rows[1]![0]!.y);
    expect(rows[1]![0]!.y).toBeGreaterThan(rows[2]![0]!.y);
    for (let i = 0; i < tops.length; i += 1) {
      for (let j = i + 1; j < tops.length; j += 1) {
        expect(distance(tops[i]!, tops[j]!)).toBeGreaterThanOrEqual(tops[i]!.radius + tops[j]!.radius - 1e-6);
      }
    }
  });

  it("puts six steps or fewer in one row, and anchors each step's nodes left of the next step's, on z = 0", () => {
    const membership = nested();
    for (const id of [...membership.keys()]) if (!steps.slice(0, 6).includes(membership.get(id)![0]!)) membership.delete(id);
    const { anchorOfNode, circles } = packGroupAnchors(membership, 100, steps.slice(0, 6));
    expect(new Set(topsOf(circles).slice(0, 6).map((circle) => circle.y.toFixed(6))).size).toBe(1);
    for (let k = 0; k + 1 < 6; k += 1) {
      const here = anchorOfNode.get(`s${k}-0`)!;
      const next = anchorOfNode.get(`s${k + 1}-0`)!;
      expect(here.x).toBeLessThan(next.x);
      expect(here.z).toBe(0);
    }
  });

  it("keeps Groups the order does not name last, and the Cluster targets follow the same rows", () => {
    const membership = flat({ s0: 4, s1: 9, s2: 2 });
    const { circles } = packGroupAnchors(membership, 100, ["s0", "s1"]);
    const x = (id: string) => circles.find((circle) => circle.id === id)!.x;
    expect(x("s0")).toBeLessThan(x("s1"));
    expect(x("s1")).toBeLessThan(x("s2"));

    const targets = packGroupDiscTargets(membership, 100, ["loose"], ["s0", "s1", "s2"]);
    const meanX = (prefix: string) => {
      const xs = [...targets].filter(([id]) => id.startsWith(prefix)).map(([, target]) => target.x);
      return xs.reduce((sum, value) => sum + value, 0) / xs.length;
    };
    expect(meanX("s0-")).toBeLessThan(meanX("s1-"));
    expect(meanX("s1-")).toBeLessThan(meanX("s2-"));
    expect(meanX("s2-")).toBeLessThan(targets.get("loose")!.x);
  });
});
