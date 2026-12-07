import { describe, expect, it } from "vitest";

import { foldStepText } from "./foldStepText";

const nameOf = (id: string) => ({ a: "services", b: "top level" })[id] ?? id;
const words = (...args: Parameters<typeof foldStepText> extends [infer B, infer A, ...unknown[]] ? [B, A] : never) =>
  foldStepText(args[0], args[1], nameOf);

describe("foldStepText", () => {
  it("names a layer that moved", () => {
    expect(words(null, { layer: 1 })).toBe("collapse a layer");
    expect(words({ layer: 1 }, { layer: 3 })).toBe("collapse a layer");
    expect(words({ layer: 2 }, null)).toBe("expand a layer");
    expect(words({ layer: 2, open: ["a"] }, { layer: 1 })).toBe("expand a layer");
  });

  it("names a Group expanded inside a folded layer or out of its own fold", () => {
    expect(words({ layer: 2 }, { layer: 2, open: ["b"] })).toBe("expand top level");
    expect(words({ layer: 0, shut: ["a"] }, null)).toBe("expand services");
  });

  it("names a Group collapsed by itself, or an expanded one folded back", () => {
    expect(words(null, { layer: 0, shut: ["a"] })).toBe("collapse services");
    expect(words({ layer: 2, open: ["a"] }, { layer: 2 })).toBe("collapse services");
  });

  it("never says shut (quiet-scene/136)", () => {
    expect(words(null, { layer: 0, shut: ["a"] })).not.toMatch(/shut/);
  });

  it("counts several Groups instead of naming one", () => {
    expect(words(null, { layer: 0, shut: ["a", "b"] })).toBe("collapse 2 Groups");
  });
});
