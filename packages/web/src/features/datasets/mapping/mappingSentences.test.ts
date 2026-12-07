import type { Mapping } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, importGraphify, importJson, reread, resetImports } from "./__fixtures__/importedDatasets";
import {
  fillSentence,
  joinList,
  kindSentences,
  leftOutSentence,
  relationSentence,
  SENTENCES,
  SLOT_WORDS,
  type Segment,
} from "./mappingSentences";
import { MEANING_WORDS, ROLE_WORDS, VIEW_WORDS, mappingView, type MappingView } from "./mappingView";

beforeEach(resetImports);

const text = (value: string): Segment => ({ type: "text", text: value });
const code = (value: string): Segment => ({ type: "code", text: value });
const chip = (slot: string, value: string, changed = false): Segment => ({ type: "chip", slot, text: value, changed });

const kindOf = (view: MappingView, key: string) => view.kinds.find((kind) => kind.key === key)!;
const relationOf = (view: MappingView, key: string) => view.relations.find((relation) => relation.key === key)!;
/** A sentence as it reads, chips and code included. */
const read = (segments: readonly Segment[]): string => segments.map((segment) => segment.text).join("");

describe("fillSentence", () => {
  it("fills each slot with its segments, keeping the text around them", () => {
    expect(
      fillSentence("Group them by {groups} {add}", {
        groups: [chip("group|Part|assembly", "assembly"), text(" and "), chip("group|Part|colour", "colour")],
        add: chip("addgroup|Part", "+ field"),
      }),
    ).toEqual([
      text("Group them by "),
      chip("group|Part|assembly", "assembly"),
      text(" and "),
      chip("group|Part|colour", "colour"),
      text(" "),
      chip("addgroup|Part", "+ field"),
    ]);
  });

  it("joins neighbouring text, drops empty text, and leaves an unknown slot as written", () => {
    expect(fillSentence("{a}{b} and {c}.", { a: text("x"), b: text("y"), c: [] })).toEqual([text("xy and .")]);
    expect(fillSentence("By {missing}.", {})).toEqual([text("By {missing}.")]);
  });

  it("puts the slots where a template says, whatever order it lists them in", () => {
    const slots = { first: chip("a", "A"), second: code("b") };
    expect(fillSentence("{first} then {second}", slots)).toEqual([chip("a", "A"), text(" then "), code("b")]);
    expect(fillSentence("{second} after {first}", slots)).toEqual([code("b"), text(" after "), chip("a", "A")]);
  });
});

describe("joinList", () => {
  it("joins items the way English lists them", () => {
    expect(joinList([[code("a")]])).toEqual([code("a")]);
    expect(joinList([[code("a")], [code("b")]])).toEqual([code("a"), text(" and "), code("b")]);
    expect(joinList([[code("a")], [code("b")], [code("c")]])).toEqual([
      code("a"),
      text(", "),
      code("b"),
      text(", and "),
      code("c"),
    ]);
    expect(joinList([])).toEqual([]);
  });
});

describe("kindSentences", () => {
  it("says where a Part comes from, what it's called and where it sits, and what it's grouped by", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(kindSentences(view, kindOf(view, "Part"))).toEqual([
      [
        text("6 "),
        chip("rename|Part", "Part"),
        text(" come from "),
        code("nodes"),
        text(" in Toy Bike_liaison_graph.json and "),
        code("parts"),
        text(" in Toy Bike_metadata.json, matched on their "),
        code("gltf_index"),
        text("."),
      ],
      [
        text("Each is called by its "),
        chip("name|Part", "name"),
        text(", "),
        chip("cut|Part", "cut at ^"),
        text(", and sits at its "),
        chip("place|Part", "center"),
        text("."),
      ],
      [text("Group them by "), chip("group|Part|assembly", "assembly"), text(" "), chip("addgroup|Part", "+ field")],
    ]);
  });

  it("uses the template with no match, no place and no groups when a kind has none", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(kindSentences(view, kindOf(view, "Part group")).map(read)).toEqual([
      "4 Part group come from partGroups in Toy Bike_metadata.json.",
      "Each is called by its name, cut at ^.",
      "Group them by nothing yet + field",
    ]);
  });

  it("marks the chips a correction changed", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const corrected: Mapping = {
      ...initial,
      readings: {
        kinds: [
          {
            kind: "Part",
            rename: "Component",
            cutAtCaret: false,
            roles: { part_name: "name", name: "keep", fastener_predicted_label: "group", center: "keep" },
          },
        ],
        relations: [],
      },
    };
    const view = mappingView(await reread(dataset, corrected), initial);
    const [from, called, grouped] = kindSentences(view, kindOf(view, "Part"));
    expect(from).toContainEqual(chip("rename|Part", "Component", true));
    // No longer placed: a whole sentence says so, and its chip places the kind again.
    expect(called).toEqual([
      text("Each is called by its "),
      chip("name|Part", "part name", true),
      text(", "),
      chip("cut|Part", "whole", true),
      text(", and has no place. "),
      chip("place|Part", "+ place", true),
    ]);
    // Whole names have no assembly to group by.
    expect(grouped).toEqual([
      text("Group them by "),
      chip("group|Part|fastener_predicted_label", "fastener predicted label", true),
      text(" "),
      chip("addgroup|Part", "+ field"),
    ]);
  });

  it("lists several groups as a list, and a single file's source by its kind field", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    const [from, called, grouped] = kindSentences(view, kindOf(view, "concept"));
    expect(read(from)).toBe("30 concept come from nodes in graph.json.");
    expect(read(called)).toBe("Each is called by its label.");
    expect(grouped).toEqual([
      text("Group them by "),
      chip("group|concept|community", "community"),
      text(" and "),
      chip("group|concept|source_location", "source location"),
      text(" "),
      chip("addgroup|concept", "+ field"),
    ]);
  });

  it("follows a translation's order with no change to the code", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    const reordered = { ...SENTENCES, kindFromMatched: "Matched on their {idField}, {sources} give {count} {kind}." };
    const [from] = kindSentences(view, kindOf(view, "Part"), reordered);
    expect(from).toEqual([
      text("Matched on their "),
      code("gltf_index"),
      text(", "),
      code("nodes"),
      text(" in Toy Bike_liaison_graph.json and "),
      code("parts"),
      text(" in Toy Bike_metadata.json give 6 "),
      chip("rename|Part", "Part"),
      text("."),
    ]);
  });
});

describe("relationSentence", () => {
  it("names the relation, its first two pairs with what it means, and where it was read from", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    expect(relationSentence(view, relationOf(view, "contains"))).toEqual([
      chip("renamerel|contains", "contains"),
      text(": Part group "),
      chip("meaning|contains", "contains"),
      text(" Part 6 and Part group "),
      chip("meaning|contains", "contains"),
      text(" Part group 3. From parts in Part group and assemblies in Part group."),
    ]);
    expect(read(relationSentence(view, relationOf(view, "interference")))).toBe(
      "interference: Part links Part 2. From edges where contact_type is “interference”.",
    );
  });

  it("shows a changed meaning, a flip and kinds by their new names", async () => {
    const dataset = await importBike();
    const initial = dataset.fileMapping;
    const corrected: Mapping = {
      ...initial,
      readings: {
        kinds: [{ kind: "Part", rename: "Component", roles: {} }],
        relations: [
          { relation: "contains", flipped: true },
          { relation: "interference", rename: "touches", meaning: "similarity" },
        ],
      },
    };
    const view = mappingView(await reread(dataset, corrected), initial);
    expect(relationSentence(view, relationOf(view, "contains"))).toEqual([
      chip("renamerel|contains", "contains"),
      text(": Component "),
      chip("meaning|contains", "contains", true),
      text(" Part group 6 and Part group "),
      chip("meaning|contains", "contains", true),
      text(" Part group 3. From parts in Part group and assemblies in Part group."),
    ]);
    expect(relationSentence(view, relationOf(view, "interference"))).toEqual([
      chip("renamerel|interference", "touches", true),
      text(": Component "),
      chip("meaning|interference", "is like", true),
      text(" Component 2. From edges where contact_type is “interference”."),
    ]);
  });

  it("lists only the first two pairs", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    const references = relationSentence(view, relationOf(view, "references"));
    expect(references.filter((segment) => segment.type === "chip" && segment.slot === "meaning|references")).toHaveLength(2);
    expect(read(references)).toBe(
      "references: code depends on code 11 and concept depends on concept 10. From links where relation is “references”.",
    );
  });
});

describe("leftOutSentence", () => {
  it("names the fields left out, or is null when none were", async () => {
    const bike = await importBike();
    expect(leftOutSentence(mappingView(bike, bike.fileMapping))).toBeNull();
    const boxes = await importJson("boxes.json", {
      nodes: [
        { id: "a", name: "A", bbox: [[0, 0], [1, 1]], hull: [[0, 0]] },
        { id: "b", name: "B", bbox: [[1, 1], [2, 2]], hull: [[1, 1]] },
      ],
      links: [{ source: "a", target: "b" }],
    });
    expect(leftOutSentence(mappingView(boxes, boxes.fileMapping))).toEqual([
      text("Left out: "),
      code("bbox"),
      text(" and "),
      code("hull"),
      text(", lists of lists."),
    ]);
  });
});

describe("the copy", () => {
  it("never uses an em dash, in the templates, the words or any sentence", async () => {
    const words = [
      ...Object.values(SENTENCES),
      ...Object.values(SLOT_WORDS),
      ...Object.values(VIEW_WORDS),
      ...Object.values(ROLE_WORDS),
      ...Object.values(MEANING_WORDS),
    ];
    for (const word of words) expect(word).not.toContain("—");
    for (const dataset of [await importBike(), await importGraphify()]) {
      const view = mappingView(dataset, dataset.fileMapping);
      const sentences = [
        ...view.kinds.flatMap((kind) => kindSentences(view, kind)),
        ...view.relations.map((relation) => relationSentence(view, relation)),
      ];
      expect(sentences.length).toBeGreaterThan(0);
      for (const segment of sentences.flat()) expect(segment.text).not.toContain("—");
    }
  });
});
