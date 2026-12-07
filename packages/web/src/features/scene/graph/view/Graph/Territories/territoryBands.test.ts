import { beforeEach, describe, expect, it } from "vitest";

import { TERRITORY_PALETTE, bandToneHex, territoryColorHex, territoryShadeHex } from "./territoryColors";
import { buildTerritoryModel, territoryGroupColors } from "./territoryModel";
import { TerritoryRecolorer, rememberedHueColors, snapshotForRecolor } from "./territoryRecolor";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { oklch } from "@/features/scene/canvas/oklab";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";

/** How far apart two hues are, in degrees, the short way round. */
const hueGap = (a: number, b: number): number => {
  const gap = Math.abs(a - b) % 360;
  return gap > 180 ? 360 - gap : gap;
};

describe("bandToneHex: the colours a Band takes (#211)", () => {
  it("runs Bands of one number along one hue, lighter to darker, and never onto a category hue", () => {
    const ramp = [0, 0.25, 0.5, 0.75, 1].map((at) => oklch(bandToneHex({ ramp: "one-hue", at })));
    for (let index = 1; index < ramp.length; index += 1) {
      expect(ramp[index]!.lightness).toBeLessThan(ramp[index - 1]!.lightness - 0.05);
      expect(hueGap(ramp[index]!.hue, ramp[0]!.hue)).toBeLessThan(8);
    }
    const colors = [0, 0.5, 1].map((at) => bandToneHex({ ramp: "one-hue", at }));
    for (const color of colors) expect(TERRITORY_PALETTE).not.toContain(color);
  });

  it("greys out a Group of nodes with no value", () => {
    expect(oklch(bandToneHex({ ramp: "neutral" })).chroma).toBeLessThan(0.01);
  });
});

describe("territories wear a Band's ramp colour; categories keep the palette (#211)", () => {
  it("uses a unit's fixed colour, tinted by rank, and the palette hue for a unit with none", () => {
    const fixed = bandToneHex({ ramp: "one-hue", at: 0.875 });
    const colors = rememberedHueColors(["f:A", "f:B"], new Map([["f:A", 2], ["f:B", 5]]), [0, 1, 0], [0, 0, 1], [fixed, null]);
    expect(colors).toEqual([fixed, territoryColorHex(5), territoryShadeHex(fixed, 1)]);
  });

  it("keeps the fixed colours through the off-frame recolour", () => {
    const fixed = bandToneHex({ ramp: "one-hue", at: 0.125 });
    const recolorer = new TerritoryRecolorer({
      scheduler: (slice) => {
        slice({ timeRemaining: () => 1000 });
        return () => {};
      },
    });
    recolorer.request(
      snapshotForRecolor({
        positions: new Float32Array([0, 0, 0, 1, 10, 0, 0, 1]),
        slotGroups: new Float32Array([0, 1]),
        slotCount: 2,
        radius: 20,
        groupKeys: ["f:no", "f:other"],
        graphAdjacency: [[1], [0]],
        previousHueByKey: new Map(),
        fixedColorOfUnit: [fixed, null],
      })
    );
    const result = recolorer.take();
    expect(result?.colors[0]).toBe(fixed);
    expect(result?.colors[1]).toBe(territoryColorHex(result!.hues[1]!));
  });

  describe("the territory model", () => {
    beforeEach(() => useNamedQueryStore.getState().clear());

    const brainWith = () => {
      const brain = createGraphologyBrain();
      ["a", "b", "c", "d"].forEach((id, index) =>
        brain.mutate.addNode(id, { id, label: id, type: "file", active: true, properties: { size: [1, 2, 3, 40][index], lot: index < 2 ? "x" : "y" } })
      );
      return brain;
    };
    const modelOf = (brain: ReturnType<typeof brainWith>) =>
      buildTerritoryModel(brain, getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!);

    it("gives each Band family its ramp colour, and publishes the same to the Legend", () => {
      const brain = brainWith();
      setLiveGrouping({ keys: [{ kind: "number", number: { of: "field", field: "size" } }] });
      const model = modelOf(brain);
      const expected = model.territories.families.map((family) => {
        const group = model.outline.groups.find((candidate) => candidate.id === family.groupId)!;
        return bandToneHex(group.tone!);
      });
      expect(model.fixedColorOfUnit).toEqual(expected);
      // The lowest Band (1 to 10) is lighter than the highest (31 to 40); sizes are whole, so their
      // Bands are named by whole values (#216 review).
      const lowest = model.territories.families.findIndex((family) => family.name === "1 to 10");
      const highest = model.territories.families.findIndex((family) => family.name === "31 to 40");
      expect(oklch(model.fixedColorOfUnit[lowest]!).lightness).toBeGreaterThan(oklch(model.fixedColorOfUnit[highest]!).lightness);

      const colors = rememberedHueColors(model.familyKeys, new Map(), model.unitOfRegion, model.shadeOfRegion, model.fixedColorOfUnit);
      const legend = territoryGroupColors(model, model.outline.groups, colors);
      expect(legend.get(model.territories.families[lowest]!.groupId)).toBe(model.fixedColorOfUnit[lowest]);
    });

    it("a Group's own colour (the Group row menu, #213) wins over its Band's ramp and the palette, and a change rebuilds", () => {
      const brain = brainWith();
      setLiveGrouping({ keys: [{ kind: "number", number: { of: "field", field: "size" } }] });
      const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
      const plain = buildTerritoryModel(brain, outline);
      const lowest = plain.territories.families.findIndex((family) => family.name === "1 to 10");
      const groupId = plain.territories.families[lowest]!.groupId;

      const given = buildTerritoryModel(brain, outline, [], { [groupId]: "#aa3366" });
      expect(given.fixedColorOfUnit[lowest]).toBe("#aa3366");
      expect(given.fixedColorOfUnit.filter((_color, index) => index !== lowest)).toEqual(
        plain.fixedColorOfUnit.filter((_color, index) => index !== lowest)
      );
      // The model compares its inputs by key: a colour given rebuilds it, as a hidden territory does.
      expect(given.hiddenKey).not.toBe(plain.hiddenKey);

      const colors = rememberedHueColors(given.familyKeys, new Map(), given.unitOfRegion, given.shadeOfRegion, given.fixedColorOfUnit);
      expect(territoryGroupColors(given, given.outline.groups, colors).get(groupId)).toBe("#aa3366");
    });

  });
});
