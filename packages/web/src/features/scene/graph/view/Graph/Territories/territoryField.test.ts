import { Color } from "three";
import { describe, expect, it } from "vitest";

import {
  TERRITORY_FIELD_GUARD,
  TerritoryField,
  territoryFieldSize,
  territoryJfaSteps,
} from "./territoryField";
import { TERRITORY_MARK } from "./territoryLook";

describe("territoryFieldSize: the distance field follows the canvas, at half resolution", () => {
  it("is half the canvas (plus the off-screen guard band), keeping square pixels", () => {
    const { width, height } = territoryFieldSize(1440, 900);
    expect(width).toBe(Math.round(1440 * 0.5 * (1 + TERRITORY_FIELD_GUARD)));
    expect(height).toBe(Math.round(900 * 0.5 * (1 + TERRITORY_FIELD_GUARD)));
    expect(width / height).toBeCloseTo(1440 / 900, 2);
  });

  it("caps the long side for very large canvases, keeping the aspect", () => {
    const { width, height } = territoryFieldSize(5000, 2500);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1024);
    expect(width / height).toBeCloseTo(2, 2);
  });

  it("never collapses to zero", () => {
    expect(territoryFieldSize(0, 0)).toEqual({ width: 1, height: 1 });
  });
});

describe("territoryJfaSteps: jump-flood passes sized by the widest reach, not the screen", () => {
  it("starts at the reach rounded up to a power of two, halves to 1, then adds one refining pass", () => {
    expect(territoryJfaSteps(806, 504, 60)).toEqual([64, 32, 16, 8, 4, 2, 1, 1]);
  });

  it("never starts past half the field", () => {
    expect(territoryJfaSteps(806, 504, 1e9)[0]).toBe(512);
  });

  it("still floods one texel when the reach is tiny or unknown", () => {
    expect(territoryJfaSteps(100, 100, 0)).toEqual([1, 1]);
    expect(territoryJfaSteps(100, 100, Number.NaN)).toEqual([1, 1]);
  });
});

describe("TerritoryField", () => {
  it("builds its passes without a GL context and releases everything on dispose", () => {
    const field = new TerritoryField(16);
    expect(field.displayMesh.frustumCulled).toBe(false);
    // Drawn behind edges (renderOrder -1) and after opaque nodes.
    expect(field.displayMesh.renderOrder).toBeLessThan(-1);
    // Nothing is drawn until the first field has been built.
    expect(field.displayMesh.visible).toBe(false);
    expect(() => field.dispose()).not.toThrow();
  });

  it("grows with the node pool: slots past the old capacity get a group too, and old ones keep theirs", () => {
    const field = new TerritoryField(16);
    field.writeSlotGroups(16, (slot) => slot % 4);
    const before = field.slotGroups;

    field.ensureCapacity(64);

    expect(field.capacity).toBe(64);
    expect(field.slotGroups.length).toBe(64);
    expect(field.slotGroups).not.toBe(before);
    expect(Array.from(field.slotGroups.slice(0, 16))).toEqual(Array.from(before));
    expect(field.slotGroups[40]).toBe(-1);

    field.writeSlotGroups(50, (slot) => (slot === 40 ? 7 : 2));
    expect(field.slotGroups[40]).toBe(7);
    expect(field.slotGroups[49]).toBe(2);
    expect(field.slotGroups[50]).toBe(-1);
    field.dispose();
  });

  it("never shrinks, and a pool that did not grow costs nothing", () => {
    const field = new TerritoryField(16);
    const groups = field.slotGroups;
    field.ensureCapacity(16);
    field.ensureCapacity(4);
    expect(field.slotGroups).toBe(groups);
    expect(field.capacity).toBe(16);
    field.dispose();
  });

  it("sizes its render targets from the canvas", () => {
    const field = new TerritoryField(16);
    field.setCanvasSize(1440, 900);
    expect(field.fieldSize).toEqual(territoryFieldSize(1440, 900));
    field.dispose();
  });

  it("writes each slot's group into the seed buffer, with -1 for no territory", () => {
    const field = new TerritoryField(16);
    field.writeSlotGroups(3, (slot) => (slot === 1 ? -1 : slot * 2));
    expect(field.slotGroups.slice(0, 3)).toEqual(new Float32Array([0, -1, 4]));
    field.dispose();
  });

  it("carries each region's family in the palette's alpha, for the family boundaries and hover", () => {
    const field = new TerritoryField(16);
    field.setGroupColors([new Color("#ff0000"), new Color("#00ff00"), new Color("#0000ff")], [0, 0, 1]);
    const palette = field.displayMesh.material.uniforms.uPalette!.value as { image: { data: Float32Array } };
    expect([3, 7, 11].map((i) => palette.image.data[i])).toEqual([0, 0, 1]);
    field.dispose();
  });

  it("passes the hovered family and the nested flag to the display pass", () => {
    const field = new TerritoryField(16);
    field.setDisplay({
      hoverGroup: -1,
      hoverFamily: 2,
      hoverMarked: false,
      hoverMix: 1,
      lineWidthPx: 1,
      opacity: 1,
      nested: true,
    });
    const uniforms = field.displayMesh.material.uniforms;
    expect(uniforms.uHoverFamily!.value).toBe(2);
    expect(uniforms.uNested!.value).toBe(1);
    field.dispose();
  });

  it("marks the regions a legend row points at in the palette, keeping each region's family readable", () => {
    const field = new TerritoryField(16);
    field.setGroupColors([new Color("#ff0000"), new Color("#00ff00"), new Color("#0000ff")], [0, 0, 1], new Set([1, 2]));
    const palette = field.displayMesh.material.uniforms.uPalette!.value as { image: { data: Float32Array } };
    const alpha = [3, 7, 11].map((i) => palette.image.data[i]!);
    expect(alpha.map((a) => a % TERRITORY_MARK)).toEqual([0, 0, 1]);
    expect(alpha.map((a) => a >= TERRITORY_MARK)).toEqual([false, true, true]);
    field.setDisplay({
      hoverGroup: -1,
      hoverFamily: -1,
      hoverMarked: true,
      hoverMix: 1,
      lineWidthPx: 1,
      opacity: 1,
      nested: false,
    });
    expect(field.displayMesh.material.uniforms.uHoverMarked!.value).toBe(1);
    field.dispose();
  });
});

