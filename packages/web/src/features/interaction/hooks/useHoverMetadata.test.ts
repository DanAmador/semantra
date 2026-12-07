import { describe, expect, it } from "vitest";

import { needsMetadata } from "@/features/interaction/hooks/useHoverMetadata";

describe("needsMetadata", () => {
  it("returns true when the label is still a bare QID", () => {
    expect(needsMetadata({ label: "Q1690549", description: "a place" })).toBe(
      true,
    );
  });

  it("returns true when the label is a bare PID", () => {
    expect(needsMetadata({ label: "P31", description: "a thing" })).toBe(true);
  });

  it("returns true when the label is empty", () => {
    expect(needsMetadata({ label: "", description: "a thing" })).toBe(true);
    expect(needsMetadata({ label: "   ", description: "a thing" })).toBe(true);
  });

  it("returns true when the label is missing", () => {
    expect(needsMetadata({ description: "a thing" })).toBe(true);
  });

  it("returns true for a good label with no description", () => {
    expect(needsMetadata({ label: "Douglas Adams" })).toBe(true);
    expect(needsMetadata({ label: "Douglas Adams", description: "" })).toBe(true);
    expect(
      needsMetadata({ label: "Douglas Adams", description: undefined }),
    ).toBe(true);
  });

  it("returns false for a good label with a real description", () => {
    expect(
      needsMetadata({ label: "Douglas Adams", description: "English author" }),
    ).toBe(false);
  });

  it("does not treat a name containing a Q/P substring as a bare id", () => {
    expect(
      needsMetadata({ label: "Q Continuum", description: "Star Trek entity" }),
    ).toBe(false);
  });
});
