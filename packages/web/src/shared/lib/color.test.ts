import { describe, expect, it } from "vitest";

import { parseColorHex, toCssString, toHexString } from "./color";

describe("color round-trip", () => {
  it("parses the 0x-prefixed form toHexString emits (the sink-color format)", () => {
    const value = 0xff94e8;
    // toHexString is what gets stored in sink binding params; parseColorHex is
    // the inverse used to read it back. They must round-trip losslessly, or
    // sinks resolve to a stale shared scratch color.
    expect(parseColorHex(toHexString(value))).toBe(value);
  });

  it("distinct sink colors resolve distinctly, not to one shared value", () => {
    const a = parseColorHex(toHexString(0xff94e8));
    const b = parseColorHex(toHexString(0x8b5cf6));
    expect(a).not.toBe(b);
  });

  it("still parses css #hex and numbers", () => {
    expect(parseColorHex("#ff94e8")).toBe(0xff94e8);
    expect(parseColorHex(0x8b5cf6)).toBe(0x8b5cf6);
    expect(toCssString(0xff94e8)).toBe("#ff94e8");
  });

  it("returns null for empty input", () => {
    expect(parseColorHex("")).toBeNull();
    expect(parseColorHex("   ")).toBeNull();
  });
});
