import { PAINT_ATTRIBUTE_KEYS } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { STRUCTURAL_ATTRS } from "./projectionNodeEvents";

// `active` is deliberately classified two ways: core's PAINT_ATTRIBUTE_KEYS (must not bump topologyVersion) vs. web's STRUCTURAL_ATTRS (gates projection membership/reheat); this test locks both so neither drops silently.
describe("GR8: `active` two-axis classification invariant", () => {
  it("treats `active` as paint (topology-metric-silent) in core", () => {
    expect(PAINT_ATTRIBUTE_KEYS.has("active")).toBe(true);
  });

  it("treats `active` as structural for the render projection", () => {
    expect(STRUCTURAL_ATTRS.has("active")).toBe(true);
  });

  it("keeps `isCollapsed` structural for the projection but NOT paint in core", () => {
    // isCollapsed changes visual edge counts / membership → structural, and it
    // must bump topologyVersion → it is intentionally absent from the paint set.
    expect(STRUCTURAL_ATTRS.has("isCollapsed")).toBe(true);
    expect(PAINT_ATTRIBUTE_KEYS.has("isCollapsed")).toBe(false);
  });
});
