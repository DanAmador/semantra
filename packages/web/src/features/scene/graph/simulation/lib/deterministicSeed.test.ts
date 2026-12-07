import { describe, expect, it } from "vitest";

import { hash01, hashCentered, hashRange } from "./deterministicSeed";

describe("deterministicSeed (PX6)", () => {
  it("hash01 is stable and in [0, 1)", () => {
    expect(hash01("node-a")).toBe(hash01("node-a"));
    for (const id of ["a", "b", "wikidata:Q42", ""]) {
      const v = hash01(id);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("different ids and different salts decorrelate", () => {
    expect(hash01("node-a")).not.toBe(hash01("node-b"));
    expect(hashRange("node-a", "angle", 0, 1)).not.toBe(
      hashRange("node-a", "radius", 0, 1),
    );
  });

  it("hashRange respects bounds; hashCentered respects amplitude", () => {
    for (const id of ["a", "b", "c"]) {
      const r = hashRange(id, "s", 50, 150);
      expect(r).toBeGreaterThanOrEqual(50);
      expect(r).toBeLessThan(150);
      const c = hashCentered(id, "s", 30);
      expect(Math.abs(c)).toBeLessThanOrEqual(15);
    }
  });
});
