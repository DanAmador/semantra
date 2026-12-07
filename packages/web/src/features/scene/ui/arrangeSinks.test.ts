import { describe, expect, it } from "vitest";

import { arrangeSinks, separationForOverlap, type SinkLayoutNode } from "./arrangeSinks";

import { signedPlaneDistance } from "@/features/scene/graph/simulation/forces/planeConstraintForce";


const sink = (id: string, x: number, y = 0, radius = 100): SinkLayoutNode => ({
  id,
  position: { x, y, z: 0 },
  radius,
});

const matrixOf = (pairs: [string, string, number][]) => {
  const m = new Map<string, Map<string, number>>();
  const set = (a: string, b: string, v: number) => {
    if (!m.has(a)) m.set(a, new Map());
    m.get(a)!.set(b, v);
  };
  for (const [a, b, v] of pairs) {
    set(a, b, v);
    set(b, a, v);
  }
  return m;
};

const sep = (
  out: Map<string, { x: number; y: number; z: number }>,
  a: string,
  b: string
) => {
  const pa = out.get(a)!;
  const pb = out.get(b)!;
  return Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
};

describe("separationForOverlap", () => {
  it("high cosine → deep lens (~max radius · 0.9)", () => {
    expect(separationForOverlap(0.9, 100, 100)).toBeCloseTo(90);
  });
  it("low cosine → disjoint (~(rA+rB) · 1.15)", () => {
    expect(separationForOverlap(0.0, 100, 100)).toBeCloseTo(230);
  });
  it("monotonic: more overlap → smaller separation", () => {
    expect(separationForOverlap(0.8, 100, 100)).toBeLessThan(
      separationForOverlap(0.3, 100, 100)
    );
  });
});

describe("arrangeSinks (SK3 solver)", () => {
  it("two aligned sinks (cos 0.9) converge toward the deep-lens separation", () => {
    const out = arrangeSinks(
      [sink("A", 0), sink("B", 400)],
      matrixOf([["A", "B", 0.9]])
    );
    expect(sep(out, "A", "B")).toBeCloseTo(90, 0); // deepLens = 90, within ±5
  });

  it("two orthogonal sinks (cos 0.0) settle at the disjoint separation", () => {
    const out = arrangeSinks(
      [sink("A", 0), sink("B", 50)], // start too close
      matrixOf([["A", "B", 0.0]])
    );
    expect(sep(out, "A", "B")).toBeGreaterThan(218); // ~230, within 5%
    expect(sep(out, "A", "B")).toBeLessThan(242);
  });

  it("never collapses concentric — enforces the hard minimum", () => {
    const out = arrangeSinks(
      [sink("A", 0), sink("B", 0)], // exactly concentric
      matrixOf([["A", "B", 1.0]]) // deep lens would pull them together
    );
    expect(sep(out, "A", "B")).toBeGreaterThanOrEqual(0.5 * 100 - 1e-6);
  });

  it("leaves a pinned sink bit-identical while the other moves", () => {
    const pinnedPos = { x: 0, y: 0, z: 0 };
    const out = arrangeSinks(
      [{ id: "A", position: { ...pinnedPos }, radius: 100 }, sink("B", 400)],
      matrixOf([["A", "B", 0.9]]),
      new Set(["A"])
    );
    expect(out.get("A")).toEqual(pinnedPos); // unmoved
    expect(out.get("B")!.x).not.toBe(400); // absorbed the whole correction
    expect(sep(out, "A", "B")).toBeCloseTo(90, 0);
  });

  it("three-sink triangle with one pinned keeps the pinned position exact", () => {
    const out = arrangeSinks(
      [sink("A", 0, 0), sink("B", 300, 0), sink("C", 150, 260)],
      matrixOf([
        ["A", "B", 0.9],
        ["A", "C", 0.2],
        ["B", "C", 0.2],
      ]),
      new Set(["A"])
    );
    expect(out.get("A")).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("0/1-sink input returns positions unchanged", () => {
    expect(arrangeSinks([], new Map()).size).toBe(0);
    const one = arrangeSinks([sink("A", 5)], new Map());
    expect(one.get("A")).toEqual({ x: 5, y: 0, z: 0 });
  });

  it("is deterministic — identical inputs give identical output", () => {
    const build = () =>
      arrangeSinks([sink("A", 0), sink("B", 350)], matrixOf([["A", "B", 0.55]]));
    expect(build().get("B")).toEqual(build().get("B"));
  });
});

describe("arrangeSinks — projection frame (PF7)", () => {
  it("(a) no frame → 3D behavior unchanged", () => {
    const noOptions = arrangeSinks([sink("A", 0), sink("B", 400)], matrixOf([["A", "B", 0.9]]));
    const explicitNullFrame = arrangeSinks(
      [sink("A", 0), sink("B", 400)],
      matrixOf([["A", "B", 0.9]]),
      new Set(),
      { frame: null }
    );
    expect(explicitNullFrame).toEqual(noOptions);
  });

  it("(b) world-XY frame on in-plane (z=0) inputs → identical to the un-framed 3D run", () => {
    // All fixture sinks start at z=0, so a full-3D relaxation never drifts z
    // away from 0 (dz is always 0 between two z=0 points), the world-XY
    // frame's post-nudge projection is therefore a no-op, exactly matching
    // the old `is2D:true` branch (which simply never touched z).
    const noFrame = arrangeSinks([sink("A", 0), sink("B", 400)], matrixOf([["A", "B", 0.9]]));
    const worldXY = arrangeSinks(
      [sink("A", 0), sink("B", 400)],
      matrixOf([["A", "B", 0.9]]),
      new Set(),
      { frame: { normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 0 } } }
    );
    expect(worldXY).toEqual(noFrame);
    for (const pos of worldXY.values()) {
      expect(pos.z).toBe(0);
    }
  });

  it("(c) an oblique frame → arranged centers lie on the plane", () => {
    const normal = { x: 1 / Math.SQRT2, y: 0, z: 1 / Math.SQRT2 };
    const origin = { x: 10, y: 0, z: 10 };
    const oblique = arrangeSinks(
      [
        { id: "A", position: { x: 10, y: 0, z: 10 }, radius: 100 },
        { id: "B", position: { x: 400, y: 50, z: 380 }, radius: 100 },
      ],
      matrixOf([["A", "B", 0.9]]),
      new Set(),
      { frame: { normal, origin } }
    );
    for (const pos of oblique.values()) {
      expect(signedPlaneDistance(pos.x, pos.y, pos.z, normal, origin)).toBeCloseTo(0, 6);
    }
  });

  it("pinned sinks are never projected — they stay bit-identical even under an active frame", () => {
    const pinnedPos = { x: 5, y: 5, z: 5 }; // deliberately off-plane
    const out = arrangeSinks(
      [{ id: "A", position: { ...pinnedPos }, radius: 100 }, sink("B", 400)],
      matrixOf([["A", "B", 0.9]]),
      new Set(["A"]),
      { frame: { normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 0 } } }
    );
    expect(out.get("A")).toEqual(pinnedPos);
  });
});
