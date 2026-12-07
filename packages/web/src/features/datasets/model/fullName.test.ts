import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, importJson, reread, resetImports } from "../mapping/__fixtures__/importedDatasets";

import { useGraphStore } from "@/entities/brain/store";
import { importedFullName } from "@/entities/query/lib/importedConnector/fullName";

beforeEach(resetImports);

const sceneNode = (label: string) => {
  const { graph } = useGraphStore.getState().brain;
  let found: string | undefined;
  graph.forEachNode((id, attrs) => {
    if (attrs.label === label) found = id;
  });
  if (!found) throw new Error(`no node labelled ${label}`);
  return graph.getNodeAttributes(found)!;
};

describe("importedFullName (#138)", () => {
  it("gives a CAD part's whole name when its label is cut at ^", async () => {
    await importBike();
    expect(importedFullName(sceneNode("Frame"))).toBe("Frame_^Bike(1)_Bike_Std");
    expect(importedFullName(sceneNode("Bolts"))).toBe("Bolts^Bike_Std");
  });

  it("gives nothing when the label is the name, whole", async () => {
    await importJson("plain.json", {
      nodes: [
        { id: "a", name: "Alpha" },
        { id: "b", name: "Beta" },
      ],
      links: [{ source: "a", target: "b" }],
    });
    expect(importedFullName(sceneNode("Alpha"))).toBeUndefined();
  });

  it("gives nothing once the names are kept whole", async () => {
    const dataset = await importBike();
    const whole = {
      ...dataset.fileMapping,
      readings: { ...dataset.fileMapping.readings, kinds: [{ kind: "Part", roles: {}, cutAtCaret: false }] },
    };
    await reread(dataset, whole);
    expect(importedFullName(sceneNode("Frame_^Bike(1)_Bike_Std"))).toBeUndefined();
  });

  it("gives nothing for a node that was not imported", () => {
    expect(importedFullName({ label: "x", properties: { name: "x^y" } })).toBeUndefined();
  });
});
