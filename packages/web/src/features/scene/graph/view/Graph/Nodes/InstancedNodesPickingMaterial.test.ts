import { describe, expect, it } from "vitest";

import { decodeNodeSlotFromPixel, InstancedNodesPickingMaterial } from "./InstancedNodesPickingMaterial";
import { NODE_GEOMETRY_RADIUS, NODE_HOVER_TARGET_RADIUS } from "./nodeConstants";

/** Mirror of the fragment shader's `slot + 1` base-256 RGB encoding. */
const encodeSlotToPixel = (slot: number): Uint8Array => {
  const idx = slot + 1;
  return new Uint8Array([
    idx % 256,
    Math.floor(idx / 256) % 256,
    Math.floor(idx / 65536) % 256,
    255,
  ]);
};

describe("decodeNodeSlotFromPixel", () => {
  it("returns null for a cleared background pixel (alpha 0)", () => {
    expect(decodeNodeSlotFromPixel(new Uint8Array([0, 0, 0, 0]))).toBeNull();
  });

  it("round-trips slot 0 (encoded as 1)", () => {
    expect(decodeNodeSlotFromPixel(encodeSlotToPixel(0))).toBe(0);
  });

  it.each([1, 42, 255, 256, 257, 65535, 65536, 16383])(
    "round-trips slot %i",
    (slot) => {
      expect(decodeNodeSlotFromPixel(encodeSlotToPixel(slot))).toBe(slot);
    },
  );

  it("treats a low-alpha pixel as a miss even with color bits set", () => {
    expect(decodeNodeSlotFromPixel(new Uint8Array([5, 0, 0, 127]))).toBeNull();
  });
});

describe("InstancedNodesPickingMaterial", () => {
  it("picks on a sphere the size nodes used to draw at, so small dots stay easy to hover", () => {
    const material = new InstancedNodesPickingMaterial();
    expect(NODE_HOVER_TARGET_RADIUS).toBeGreaterThan(NODE_GEOMETRY_RADIUS);
    expect(material.uniforms.uPickScale.value).toBeCloseTo(NODE_HOVER_TARGET_RADIUS / NODE_GEOMETRY_RADIUS, 10);
    expect(material.vertexShader).toContain("vec4(position * uPickScale, 1.0)");
  });

  it("orders overlapping targets by each pixel's distance from the target's centre, not by depth in the scene (#207)", () => {
    const material = new InstancedNodesPickingMaterial();
    // The depth test keeps the smallest value per pixel: written here as the pixel's distance from
    // its instance's centre, so the target whose centre is nearest the pointer wins the pixel.
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(true);
    expect(material.fragmentShader).toContain("distance(gl_FragCoord.xy, centrePx) / length(uViewport)");
    expect(material.fragmentShader).toMatch(/gl_FragDepth\s*=\s*clamp\(fromCentre/);
    // The centre travels from the vertex stage, and the buffer's size comes in as a uniform.
    expect(material.vertexShader).toContain("vCentreNdc = centre.xy / centre.w");
    expect(material.uniforms.uViewport.value.toArray()).toEqual([1, 1]);
  });
});
