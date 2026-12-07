import {
  GRAPHIFY_READY_MAPPING,
  inferMapping,
  parseGraphFiles,
  shapeOf,
  summarizeBlueprint,
  type ReadyMapping,
} from "@semantra/core";
import { describe, expect, it } from "vitest";

import { readyMappingSentences } from "./readyMappingSentences";

import type { Segment } from "@/features/datasets/mapping/mappingSentences";
import { bikeFullLiaison, bikeMetadata } from "@/features/datasets/model/__fixtures__/toyBike";

/** A Ready mapping as sentences with nothing loaded (#195): what the Connector library reads out. */

/** A sentence as it reads: code in backticks, a value in brackets. */
const said = (segments: readonly Segment[]): string =>
  segments.map((segment) => (segment.type === "code" ? `\`${segment.text}\`` : segment.type === "chip" ? `[${segment.text}]` : segment.text)).join("");

/** The made-up toy bike's two files, saved as a mapping: kinds read from collections, joined on an id. */
const bike = (): ReadyMapping => {
  const files = [bikeFullLiaison(), bikeMetadata()];
  const mapping = inferMapping(files);
  return {
    id: "saved:bike",
    name: "Toy bike",
    shape: shapeOf(mapping, files),
    mapping,
    summary: summarizeBlueprint(parseGraphFiles(files).blueprint),
  };
};

describe("readyMappingSentences", () => {
  it("says what one node-link file must have, and how its nodes are read", () => {
    const sentences = readyMappingSentences(GRAPHIFY_READY_MAPPING);
    expect(sentences.files.map((file) => [file.label, said(file.fits)])).toEqual([
      ["", "Fits a file that has `nodes` (with `community` and `file_type`) and `links` (with `relation`)."],
    ]);
    expect(sentences.kinds.map((kind) => [kind.name, kind.lines.map(said)])).toEqual([
      [
        "Every kind",
        [
          "Nodes come from `nodes`, split into kinds by their `file_type`.",
          "Each is called by its [label].",
          "Group them by [community], and by [source file] as a path.",
        ],
      ],
    ]);
  });

  it("says one sentence per relation of the summary, with what each means and between which kinds", () => {
    const relations = Object.fromEntries(
      readyMappingSentences(GRAPHIFY_READY_MAPPING).relations.map((relation) => [relation.key, said(relation.sentence)]),
    );
    expect(Object.keys(relations)).toEqual(GRAPHIFY_READY_MAPPING.summary!.relations.map((relation) => relation.name));
    expect(relations.calls).toBe("[calls]: code [depends on] code.");
    expect(relations.method).toBe("[method]: code [contains] code.");
    // Two pairs are said; the rest are counted.
    expect(relations.references).toBe("[references]: code [depends on] code and concept [depends on] code, and 7 more.");
    expect(relations.semantically_similar_to).toBe(
      "[semantically_similar_to]: code [is like] code and concept [is like] concept, and 1 more.",
    );
  });

  it("says where each kind of a several-file mapping comes from, by file, and what every kind is called and placed by", () => {
    const sentences = readyMappingSentences(bike());
    expect(sentences.files.map((file) => [file.label, said(file.fits)])).toEqual([
      ["File 1 of 2", "Fits a file that has `nodes` (with `gltf_index`) and `edges` (with `contact_type`)."],
      ["File 2 of 2", "Fits a file that has `parts` and `partGroups`."],
    ]);
    expect(sentences.kinds.map((kind) => [kind.name, kind.lines.map(said)])).toEqual([
      ["Part", ["They come from `nodes` in file 1 and `parts` in file 2, matched on their `gltf_index`."]],
      ["Part group", ["They come from `partGroups` in file 2."]],
      ["Every kind", ["Each is called by its [name], [cut at ^], and sits at its [center world]."]],
    ]);
    expect(sentences.relations.map((relation) => said(relation.sentence))).toContain(
      "[contains]: Part group [contains] Part and Part group [contains] Part group.",
    );
  });

  it("says a kind's own name and groups when the mapping's readings set them, under the name it was given", () => {
    const ready = bike();
    ready.mapping = {
      ...ready.mapping,
      readings: {
        ...ready.mapping.readings,
        kinds: [{ kind: "Part", rename: "Component", roles: { part_name: "name", volume: "group" }, cutAtCaret: false }],
      },
    };
    const part = readyMappingSentences(ready).kinds[0]!;
    expect(part.name).toBe("Component");
    expect(part.lines.map(said).slice(1)).toEqual([
      "Each is called by its [part name] and sits at its [center world].",
      "Group them by [volume].",
    ]);
  });

  it("says a containment from its parent, whichever way its links run", () => {
    const ready: ReadyMapping = {
      ...GRAPHIFY_READY_MAPPING,
      summary: {
        kinds: [{ name: "Employee" }, { name: "Manager" }],
        relations: [{ name: "part_of", character: "containment", parentEnd: "target", pairs: [{ from: "Employee", to: "Manager" }] }],
      },
    };
    expect(readyMappingSentences(ready).relations.map((relation) => said(relation.sentence))).toEqual([
      "[part_of]: Manager [contains] Employee.",
    ]);
  });

  it("has no relation sentences for a mapping that keeps no summary", () => {
    const { summary: _summary, ...bare } = GRAPHIFY_READY_MAPPING;
    expect(readyMappingSentences(bare).relations).toEqual([]);
  });
});
