import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { defaultCategoryFor, groupingVocabularyFor } from "./activeGroupings";
import { groupingKeyVocabulary } from "./groupingVocabulary";

import { useGraphStore } from "@/entities/brain/store";
import {
  importBike,
  importBikeLiaison,
  importGraphify,
  reread,
  resetImports,
} from "@/features/datasets/mapping/__fixtures__/importedDatasets";
import { setFieldRole, setMeaning } from "@/features/datasets/mapping/mappingEdits";
import { mappingView } from "@/features/datasets/mapping/mappingView";

beforeEach(resetImports);

const vocabulary = () => groupingVocabularyFor(useGraphStore.getState().brain);
const fields = () => vocabulary().fields.map((entry) => entry.field);
const containmentOf = (relation: string) =>
  vocabulary().relations.find((entry) => entry.relation === relation)?.containment;

describe("an imported Dataset's Grouping keys follow its Mapping (#144)", () => {
  it("offers the fields the Mapping groups by, and reads containment from the Blueprint", async () => {
    await importBike();
    expect(fields()).toContain("assembly");
    expect(fields()).not.toContain("fastener_predicted_label");
    expect(containmentOf("contains")).toBe(true);
    expect(containmentOf("interference")).toBe(false);
  });

  it("offers a field once the Mapping groups by it, and drops one it no longer groups by", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    let mapping = setFieldRole(dataset.fileMapping, view, "Part", "fastener_predicted_label", "group");
    mapping = setFieldRole(mapping, view, "Part", "assembly", "keep");
    mapping = setFieldRole(mapping, view, "Part group", "assembly", "keep");
    await reread(dataset, mapping);
    expect(fields()).toContain("fastener_predicted_label");
    expect(fields()).not.toContain("assembly");
  });

  it("offers a relation set to contains as a Hierarchy, and no longer one set away from it", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    const mapping = setMeaning(setMeaning(dataset.fileMapping, "interference", "containment", view), "contains", "similarity", view);
    await reread(dataset, mapping);
    expect(containmentOf("interference")).toBe(true);
    expect(containmentOf("contains")).toBe(false);
    expect(vocabulary().relations[0]?.relation).toBe("interference");
  });
});

describe("an imported Dataset's default category (#119)", () => {
  const brain = () => useGraphStore.getState().brain;
  const typeOf = (id: string) => brain().getNodeAttributes(id)?.type ?? null;

  it("is the kind for the Graphify sample, so each node's key is its type, as the Cluster preset sorted before", async () => {
    await importGraphify();
    const category = defaultCategoryFor(brain());
    expect(category.field).toBe("kind");
    const mismatched: string[] = [];
    brain().graph.forEachNode((id) => {
      if (category.keyOf(id) !== typeOf(id)) mismatched.push(id);
    });
    expect(brain().graph.order).toBe(393);
    expect(mismatched).toEqual([]);
  });

  it("is the field the Mapping groups by when the nodes have no kind", async () => {
    await importBikeLiaison();
    const category = defaultCategoryFor(brain());
    expect(category.field).toBe("assembly");
    const keys = new Set<string | null>();
    brain().graph.forEachNode((id) => {
      keys.add(category.keyOf(id));
      expect(typeOf(id)).toBeNull();
    });
    // Before, every node sorted into one cluster (no kind); now one per assembly.
    expect(keys.size).toBeGreaterThan(1);
  });

  it("follows a correction: a field the Mapping stops grouping by stops being the default", async () => {
    const dataset = await importBikeLiaison();
    expect(defaultCategoryFor(brain()).field).toBe("assembly");
    const view = mappingView(dataset, dataset.fileMapping);
    const kinds = view.kinds.map((kind) => kind.key);
    let mapping = dataset.fileMapping;
    for (const kind of kinds) mapping = setFieldRole(mapping, view, kind, "assembly", "keep");
    await reread(dataset, mapping);
    expect(defaultCategoryFor(brain()).field).toBe("kind");
  });
});

describe("groupingKeyVocabulary with a Dataset's vocabulary", () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({
    id: `n${index}`,
    sourceId: index < 5 ? "imported" : "live",
    // Half the nodes each have their own `unique`: too many values for the data's rule.
    properties: index < 5 ? { unique: `u${index}`, few: `f${index % 2}` } : { few: `f${index % 2}` },
  }));
  const links = [
    { source: "n0", target: "n1", type: "contains" },
    { source: "n5", target: "n6", type: "part_of" },
  ];
  const told = (sourceId: string) =>
    sourceId === "imported"
      ? { groupFields: new Set(["unique"]), containment: new Map([["contains", false]]) }
      : undefined;

  it("offers a grouped field whatever its share of values, and live fields by the data's rule", () => {
    const read = groupingKeyVocabulary({ nodes, links }, told);
    expect(read.fields.map((entry) => entry.field).sort()).toEqual(["few", "unique"]);
    expect(read.fields.find((entry) => entry.field === "unique")?.distinct).toBe(5);
  });

  it("takes a relation's containment from the Blueprint over the known names", () => {
    const read = groupingKeyVocabulary({ nodes, links }, told);
    expect(read.relations.find((entry) => entry.relation === "contains")?.containment).toBe(false);
  });
});
