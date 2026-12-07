import type { Mapping, MappingFieldRole } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import {
  importBike,
  importFullBike,
  importGraphify,
  importJson,
  reread,
  resetImports,
} from "./__fixtures__/importedDatasets";
import {
  flipRelation,
  renameKind,
  renameRelation,
  setCutAtCaret,
  setFieldRole,
  setMeaning,
} from "./mappingEdits";
import { mappingView, type MappingView } from "./mappingView";

beforeEach(resetImports);

/** The toy bike as imported: its inferred Mapping and the view of it. */
const bike = async (): Promise<{ mapping: Mapping; view: MappingView }> => {
  const dataset = await importBike();
  return { mapping: dataset.fileMapping, view: mappingView(dataset, dataset.fileMapping) };
};

/** Frozen all the way down, so an edit that mutates its input throws. */
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
};

describe("renameKind", () => {
  it("names a kind as the files name it, and a blank or the files' own name clears it", async () => {
    const { mapping, view } = await bike();
    const renamed = renameKind(mapping, "Part", "  Component ", view);
    expect(renamed.readings).toEqual({ kinds: [{ kind: "Part", roles: {}, rename: "Component" }], relations: [] });
    expect(renameKind(renamed, "Part", "Piece", view).readings.kinds).toEqual([{ kind: "Part", roles: {}, rename: "Piece" }]);
    expect(renameKind(renamed, "Part", "   ", view).readings.kinds).toEqual([]);
    expect(renameKind(renamed, "Part", "Part", view).readings.kinds).toEqual([]);
    expect(JSON.stringify(renameKind(renamed, "Part", "", view))).toBe(JSON.stringify(mapping));
  });

  it("keeps the kind's other corrections when the rename is cleared", async () => {
    const { mapping, view } = await bike();
    const cut = setCutAtCaret(renameKind(mapping, "Part", "Component", view), "Part", false);
    expect(renameKind(cut, "Part", "", view).readings.kinds).toEqual([{ kind: "Part", roles: {}, cutAtCaret: false }]);
  });

  it("refuses a name another kind is shown under", async () => {
    const { mapping, view } = await bike();
    expect(renameKind(mapping, "Part", "Part group", view)).toBe(mapping);
    expect(renameKind(mapping, "Part group", " Part ", view)).toBe(mapping);
    // Once Part is shown as Component, its old name is free; clearing Part's rename is then refused.
    const component = renameKind(mapping, "Part", "Component", view);
    const both = renameKind(component, "Part group", "Part", view);
    expect(both.readings.kinds.map((reading) => [reading.kind, reading.rename])).toEqual([
      ["Part", "Component"],
      ["Part group", "Part"],
    ]);
    expect(renameKind(both, "Part", "", view)).toBe(both);
    expect(renameKind(both, "Part", "Part group", view).readings.kinds[0]?.rename).toBe("Part group");
  });

  it("refuses a name another kind of a single file is shown under", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(renameKind(dataset.fileMapping, "code", "concept", view)).toBe(dataset.fileMapping);
    // Graphify's ready mapping already reads each kind; the rename joins code's reading.
    const renamed = renameKind(dataset.fileMapping, "code", "Code", view).readings.kinds;
    expect(renamed).toHaveLength(dataset.fileMapping.readings.kinds.length);
    expect(renamed.find((reading) => reading.kind === "code")).toEqual({
      ...dataset.fileMapping.readings.kinds.find((reading) => reading.kind === "code"),
      rename: "Code",
    });
  });
});

describe("renameRelation", () => {
  it("names a relation as the files name it, and a blank or the same name clears it", async () => {
    const { mapping, view } = await bike();
    const renamed = renameRelation(mapping, "interference", "touches", view);
    expect(renamed.readings).toEqual({ kinds: [], relations: [{ relation: "interference", rename: "touches" }] });
    expect(renameRelation(renamed, "interference", "", view).readings.relations).toEqual([]);
    expect(renameRelation(renamed, "interference", "interference", view).readings.relations).toEqual([]);
  });

  it("refuses a name another relation is shown under", async () => {
    const { mapping, view } = await bike();
    expect(renameRelation(mapping, "interference", "clearance", view)).toBe(mapping);
    const touches = renameRelation(mapping, "interference", "touches", view);
    expect(renameRelation(touches, "clearance", "touches", view)).toBe(touches);
    expect(renameRelation(touches, "clearance", "interference", view).readings.relations).toEqual([
      { relation: "interference", rename: "touches" },
      { relation: "clearance", rename: "interference" },
    ]);
  });
});

describe("setFieldRole", () => {
  it("sets a field's role for one kind, keyed by the field as the files name it", async () => {
    const { mapping, view } = await bike();
    expect(setFieldRole(mapping, view, "Part", "fastener_predicted_label", "group").readings.kinds).toEqual([
      { kind: "Part", roles: { fastener_predicted_label: "group" } },
    ]);
    // The Place is stored as `position` and read from `center`: the reading names `center`.
    expect(setFieldRole(mapping, view, "Part", "position", "hide").readings.kinds).toEqual([
      { kind: "Part", roles: { center: "hide" } },
    ]);
    expect(setFieldRole(mapping, view, "Part", "center", "keep").readings.kinds).toEqual([
      { kind: "Part", roles: { center: "keep" } },
    ]);
  });

  it("setting the Name demotes the kind's previous Name to Just keep", async () => {
    const { mapping, view } = await bike();
    expect(setFieldRole(mapping, view, "Part", "part_name", "name").readings.kinds).toEqual([
      { kind: "Part", roles: { name: "keep", part_name: "name" } },
    ]);
  });

  it("setting the Place demotes the kind's previous Place to Just keep", async () => {
    const { mapping, view } = await bike();
    expect(setFieldRole(mapping, view, "Part", "solidIndex", "place").readings.kinds).toEqual([
      { kind: "Part", roles: { center: "keep", solidIndex: "place" } },
    ]);
  });

  it("keeps one Name when the view is a step behind the Mapping", async () => {
    const { mapping, view } = await bike();
    const named = setFieldRole(mapping, view, "Part", "part_name", "name");
    // `view` still shows `name` as the Name; the readings say `part_name` is. Just keep is
    // `part_name`'s first guess, so no reading is left for it.
    expect(setFieldRole(named, view, "Part", "gltf_index", "name").readings.kinds).toEqual([
      { kind: "Part", roles: { name: "keep", gltf_index: "name" } },
    ]);
    expect(setFieldRole(named, view, "Part", "name", "name").readings.kinds).toEqual([]);
  });

  it("leaves the Mapping as it is when the field already has that role", async () => {
    const { mapping, view } = await bike();
    expect(setFieldRole(mapping, view, "Part", "name", "name")).toBe(mapping);
    expect(setFieldRole(mapping, view, "Part", "nowhere", "keep")).toBe(mapping);
  });

  it("re-reads with the new Name, and the view shows it changed", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const view = mappingView(dataset, initial);
    const after = mappingView(await reread(dataset, setFieldRole(initial, view, "Part", "part_name", "name")), initial);
    const part = after.kinds.find((kind) => kind.key === "Part")!;
    expect(part.fields.find((field) => field.role === "name")).toMatchObject({ shown: "part_name", initialRole: "keep" });
    expect(part.fields.find((field) => field.shown === "name")).toMatchObject({ role: "keep", initialRole: "name" });
    expect(after.changeCount).toBe(2);
  });
});

describe("a Place the metadata fills in (#189)", () => {
  const placesOf = (view: MappingView) =>
    view.kinds
      .find((kind) => kind.key === "Part")!
      .fields.filter((field) => field.role === "place")
      .map((field) => field.shown);

  it("lists the export's center_world as the Place first, then the metadata's center", async () => {
    const dataset = await importFullBike();
    expect(dataset.fileMapping.fields).toMatchObject({ position: "center_world", positionFillIns: ["center"] });
    expect(dataset.stats.positionedNodes).toBe(6);
    expect(placesOf(mappingView(dataset, dataset.fileMapping))).toEqual(["center_world", "center"]);
  });

  it("leaves the Mapping as it is when the export's center_world is picked again", async () => {
    const dataset = await importFullBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(setFieldRole(dataset.fileMapping, view, "Part", "center_world", "place")).toBe(dataset.fileMapping);
  });

  it("makes the metadata's center the only Place when it is picked", async () => {
    const dataset = await importFullBike();
    const initial = dataset.fileMapping;
    const mapping = setFieldRole(initial, mappingView(dataset, initial), "Part", "center", "place");
    expect(mapping.readings.kinds).toEqual([{ kind: "Part", roles: { center_world: "keep", center: "place" } }]);
    const after = await reread(dataset, mapping);
    expect(after.stats.positionedNodes).toBe(5);
    expect(placesOf(mappingView(after, initial))).toEqual(["center"]);
  });

  it("stops the metadata filling in once its center is just kept", async () => {
    const dataset = await importFullBike();
    const initial = dataset.fileMapping;
    const mapping = setFieldRole(initial, mappingView(dataset, initial), "Part", "center", "keep");
    expect(mapping.readings.kinds).toEqual([{ kind: "Part", roles: { center: "keep" } }]);
    const after = await reread(dataset, mapping);
    expect(after.stats.positionedNodes).toBe(6);
    expect(placesOf(mappingView(after, initial))).toEqual(["center_world"]);
  });
});

describe("a role set back to where it started", () => {
  /** Apply an edit, re-read with it, and hand back the new Mapping and its view, as the panel does. */
  const step = async (dataset: Awaited<ReturnType<typeof importBike>>, edit: (view: MappingView) => Mapping) => {
    const mapping = edit(mappingView(dataset, dataset.fileMapping));
    return { mapping, dataset: await reread(dataset, mapping) };
  };

  it.each<[string, string, string, MappingFieldRole, MappingFieldRole]>([
    ["the Name moved and back", "part_name", "name", "name", "name"],
    ["the Place moved and back", "solidIndex", "center", "place", "place"],
    ["a field hidden and shown again", "volume", "volume", "hide", "measure"],
    ["a field grouped by and just kept again", "fastener_predicted_label", "fastener_predicted_label", "group", "keep"],
  ])("leaves no reading: %s", async (_name, field, back, role, backRole) => {
    const imported = await importBike();
    const original = JSON.stringify(imported.fileMapping);
    const first = await step(imported, (view) => setFieldRole(imported.fileMapping, view, "Part", field, role));
    expect(first.mapping.readings.kinds).toHaveLength(1);
    const second = await step(first.dataset, (view) => setFieldRole(first.mapping, view, "Part", back, backRole));
    expect(JSON.stringify(second.mapping)).toBe(original);
    expect(mappingView(second.dataset, imported.fileMapping).changeCount).toBe(0);
  });

  it("sends a demoted Place back to its first guess", async () => {
    const imported = await importBike();
    const placed = setFieldRole(imported.fileMapping, mappingView(imported, imported.fileMapping), "Part", "solidIndex", "place");
    const view = mappingView(await reread(imported, placed), imported.fileMapping);
    expect(view.kinds[0]?.fields.find((field) => field.shown === "solidIndex")).toMatchObject({ role: "place", guess: "measure" });
    // `center` (a plain field while it isn't the Place) is the Place again, and `solidIndex` a
    // Measure, as the data suggests: nothing to write.
    expect(setFieldRole(placed, view, "Part", "center", "place").readings.kinds).toEqual([]);
  });

  it("keeps the kind's rename when its roles go back", async () => {
    const { mapping, view } = await bike();
    const renamed = setFieldRole(renameKind(mapping, "Part", "Component", view), view, "Part", "volume", "hide");
    expect(setFieldRole(renamed, view, "Part", "volume", "measure").readings.kinds).toEqual([
      { kind: "Part", roles: {}, rename: "Component" },
    ]);
  });
});

describe("a Place read from two fields", () => {
  const POINTS = {
    nodes: [
      { id: "a", name: "Alpha", x: 0, y: 0 },
      { id: "b", name: "Beta", x: 1, y: 2 },
      { id: "c", name: "Gamma", x: 3, y: 1 },
    ],
    links: [
      { source: "a", target: "b" },
      { source: "b", target: "c" },
    ],
  };

  it("is keyed x,y, turned off and on again", async () => {
    const dataset = await importJson("points.json", POINTS);
    const initial = dataset.fileMapping;
    const view = mappingView(dataset, initial);
    const off = setFieldRole(initial, view, "", "position", "keep");
    expect(off.readings.kinds).toEqual([{ kind: "", roles: { "x,y": "keep" } }]);

    const unplaced = mappingView(await reread(dataset, off), initial);
    expect(unplaced.placedCount).toBe(0);
    const on = setFieldRole(off, unplaced, "", "x,y", "place");
    expect(JSON.stringify(on)).toBe(JSON.stringify(initial));
  });
});

describe("a meaning, a cut or a flip set back to where it started", () => {
  const relationIn = (view: MappingView, key: string) => view.relations.find((relation) => relation.key === key)!;

  it("contains, then is like, then contains again: no reading, the same pairs and no change", async () => {
    const imported = await importBike();
    const initial = imported.fileMapping;
    const view = mappingView(imported, initial);
    const similar = setMeaning(initial, "contains", "similarity", view);
    expect(similar.readings.relations).toEqual([{ relation: "contains", meaning: "similarity" }]);

    const read = mappingView(await reread(imported, similar), initial);
    expect(relationIn(read, "contains")).toMatchObject({ meaning: "similarity", guess: "containment" });
    const back = setMeaning(similar, "contains", "containment", read);
    expect(JSON.stringify(back)).toBe(JSON.stringify(initial));

    const after = mappingView(await reread(imported, back), initial);
    expect(after.changeCount).toBe(0);
    expect(relationIn(after, "contains").pairs).toEqual(relationIn(view, "contains").pairs);
  });

  it("drops a flip with the meaning when a relation goes back to what the files suggest", async () => {
    const { mapping, view } = await bike();
    const flippedDependency = flipRelation(setMeaning(mapping, "contains", "dependency", view), "contains", view);
    expect(flippedDependency.readings.relations).toEqual([{ relation: "contains", meaning: "dependency", flipped: true }]);
    expect(JSON.stringify(setMeaning(flippedDependency, "contains", "containment", view))).toBe(JSON.stringify(mapping));
  });

  it("changes nothing when a relation is given the meaning it has, and keeps its flip", async () => {
    const { mapping, view } = await bike();
    const flipped = flipRelation(mapping, "contains", view);
    expect(setMeaning(flipped, "contains", "containment", view)).toBe(flipped);
    expect(setMeaning(mapping, "interference", "unknown", view)).toBe(mapping);
  });

  it("follows the relation's name as it is now: a name that says similar suggests is like", async () => {
    const imported = await importBike();
    const initial = imported.fileMapping;
    const renamed = renameRelation(initial, "interference", "similar parts", mappingView(imported, initial));
    const named = mappingView(await reread(imported, renamed), initial);
    expect(relationIn(named, "interference")).toMatchObject({ meaning: "similarity", guess: "similarity" });

    const links = setMeaning(renamed, "interference", "unknown", named);
    expect(links.readings.relations).toEqual([{ relation: "interference", rename: "similar parts", meaning: "unknown" }]);
    const read = mappingView(await reread(imported, links), initial);
    expect(JSON.stringify(setMeaning(links, "interference", "similarity", read))).toBe(JSON.stringify(renamed));
  });

  it("cut, then whole, then cut again: no reading and no change", async () => {
    const imported = await importBike();
    const initial = imported.fileMapping;
    const whole = setCutAtCaret(initial, "Part", false, mappingView(imported, initial));
    expect(whole.readings.kinds).toEqual([{ kind: "Part", roles: {}, cutAtCaret: false }]);

    const read = mappingView(await reread(imported, whole), initial);
    expect(read.kinds.find((kind) => kind.key === "Part")).toMatchObject({ cut: false, guessCut: true });
    const cut = setCutAtCaret(whole, "Part", true, read);
    expect(JSON.stringify(cut)).toBe(JSON.stringify(initial));
    expect(mappingView(await reread(imported, cut), initial).changeCount).toBe(0);
  });

  it("flipped twice leaves no reading", async () => {
    const { mapping, view } = await bike();
    const once = flipRelation(mapping, "contains", view);
    expect(once.readings.relations).toEqual([{ relation: "contains", flipped: true }]);
    expect(JSON.stringify(flipRelation(once, "contains", view))).toBe(JSON.stringify(mapping));
  });

  it("a flip on a relation that means links or is like writes nothing", async () => {
    const { mapping, view } = await bike();
    expect(flipRelation(mapping, "interference", view)).toBe(mapping);
    const dataset = await importGraphify();
    const graphify = mappingView(dataset, dataset.fileMapping);
    expect(flipRelation(dataset.fileMapping, "semantically_similar_to", graphify)).toBe(dataset.fileMapping);
    expect(flipRelation(dataset.fileMapping, "calls", graphify).readings.relations).toEqual([
      ...dataset.fileMapping.readings.relations,
      { relation: "calls", flipped: true },
    ]);
  });
});

describe("setCutAtCaret", () => {
  it("says whether a kind's names are cut at ^", async () => {
    const { mapping } = await bike();
    expect(setCutAtCaret(mapping, "Part", false).readings.kinds).toEqual([{ kind: "Part", roles: {}, cutAtCaret: false }]);
    expect(setCutAtCaret(mapping, "Part", true).readings.kinds).toEqual([{ kind: "Part", roles: {}, cutAtCaret: true }]);
  });
});

describe("setMeaning and flipRelation", () => {
  it("sets what a relation means", async () => {
    const { mapping } = await bike();
    expect(setMeaning(mapping, "interference", "similarity").readings.relations).toEqual([
      { relation: "interference", meaning: "similarity" },
    ]);
  });

  it("flips a containment or a dependency, and a second flip puts it back", async () => {
    const { mapping } = await bike();
    const flipped = flipRelation(mapping, "contains");
    expect(flipped.readings.relations).toEqual([{ relation: "contains", flipped: true }]);
    expect(flipRelation(flipped, "contains").readings.relations).toEqual([]);
    const dependency = setMeaning(mapping, "interference", "dependency");
    expect(flipRelation(dependency, "interference").readings.relations).toEqual([
      { relation: "interference", meaning: "dependency", flipped: true },
    ]);
  });

  it("does not flip a relation read as is like or links", async () => {
    const { mapping } = await bike();
    const similar = setMeaning(mapping, "interference", "similarity");
    expect(flipRelation(similar, "interference")).toBe(similar);
  });

  it("leaving contains or depends on clears the flip", async () => {
    const { mapping } = await bike();
    const flipped = flipRelation(mapping, "contains");
    expect(setMeaning(flipped, "contains", "similarity").readings.relations).toEqual([
      { relation: "contains", meaning: "similarity" },
    ]);
    expect(setMeaning(flipped, "contains", "unknown").readings.relations).toEqual([
      { relation: "contains", meaning: "unknown" },
    ]);
    expect(setMeaning(flipped, "contains", "dependency").readings.relations).toEqual([
      { relation: "contains", flipped: true, meaning: "dependency" },
    ]);
  });
});

describe("every edit", () => {
  it("returns a new Mapping and never changes the one it was given", async () => {
    const { mapping, view } = await bike();
    const corrected = deepFreeze(
      flipRelation(
        renameRelation(
          setFieldRole(renameKind(mapping, "Part", "Component", view), view, "Part", "volume", "hide"),
          "clearance",
          "gap",
          view,
        ),
        "contains",
      ),
    );
    const before = JSON.stringify(corrected);
    const edits: ((input: Mapping) => Mapping)[] = [
      (input) => renameKind(input, "Part", "Piece", view),
      (input) => renameKind(input, "Part", "", view),
      (input) => renameKind(input, "Part group", "Assembly", view),
      (input) => renameRelation(input, "clearance", "", view),
      (input) => renameRelation(input, "interference", "touches", view),
      (input) => setFieldRole(input, view, "Part", "part_name", "name"),
      (input) => setFieldRole(input, view, "Part", "volume", "measure"),
      (input) => setFieldRole(input, view, "Part group", "solidIndex", "place"),
      (input) => setCutAtCaret(input, "Part", false),
      (input) => setMeaning(input, "contains", "similarity"),
      (input) => setMeaning(input, "interference", "containment"),
      (input) => flipRelation(input, "contains"),
    ];
    for (const edit of edits) {
      const result = edit(corrected);
      expect(result).not.toBe(corrected);
      expect(JSON.stringify(corrected)).toBe(before);
    }
  });
});
