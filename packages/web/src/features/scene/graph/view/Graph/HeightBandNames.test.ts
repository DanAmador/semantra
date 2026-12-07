// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { bandNameText, writeBandNames } from "./HeightBandNames";

import type { HeightBand } from "@/features/scene/graph/simulation/lib/heightBy";

const bands: HeightBand[] = [
  { level: 5, name: "Hubs", count: 3, top: 100, bottom: 90 },
  { level: 4, name: "Maps of maps", count: 0, top: 90, bottom: 76 },
  { level: 3, name: "Maps", count: 6, top: 76, bottom: 57 },
  { level: 2, name: "Linked", count: 288, top: 57, bottom: 28.5 },
  { level: 1, name: "Unlinked", count: 94, top: 28.5, bottom: 0 },
];

describe("Height by role's band names (semantra/obsidian-demo/145)", () => {
  it("names a band by its level and name, with no em dash", () => {
    expect(bandNameText({ level: 5, name: "Hubs" })).toBe("5 · Hubs");
  });

  it("writes one name per band with its count, at its band's height, and hides one off screen", () => {
    const root = document.createElement("div");
    // Screen y: 100 world units over 500 px, flipped, and Unlinked pushed below the Scene.
    writeBandNames(root, bands, (band) => (band.level === 1 ? 900 : (100 - (band.top + band.bottom) / 2) * 5), 500);

    const names = [...root.children] as HTMLElement[];
    expect(names.map((name) => name.textContent)).toEqual([
      "5 · Hubs3",
      "4 · Maps of maps0",
      "3 · Maps6",
      "2 · Linked288",
      "1 · Unlinked94",
    ]);
    expect(names.map((name) => name.lastElementChild!.textContent)).toEqual(["3", "0", "6", "288", "94"]);
    expect(names[0]!.style.transform).toBe("translateY(calc(25px - 50%))");
    expect(names[0]!.style.visibility).toBe("visible");
    expect(names[4]!.style.visibility).toBe("hidden");

    // A layout with fewer bands drops the rest.
    writeBandNames(root, bands.slice(0, 2), () => 10, 500);
    expect(root.children).toHaveLength(2);
  });
});
