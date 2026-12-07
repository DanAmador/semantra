// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  applyMapping,
  inferMapping,
  parseGraphFiles,
  type Mapping,
  type MappingFieldRole,
} from "../../../src/graph/adapters/graphFiles";
import {
  blueprintRoleOf,
  defaultFieldRole,
  mappingFieldRoles,
} from "../../../src/graph/adapters/mappingRoles";
import type { NodeLinkFieldMapping } from "../../../src/graph/adapters/nodeLink";
import type { FieldProfile, FieldRole } from "../../../src/graph/blueprint/types";

import { files } from "./bikeFiles";

/**
 * The Mapping panel's roles for each field (#143): its first guesses, stricter than the
 * Blueprint's field roles, and the corrections a Mapping's readings hold over them.
 */

const FIELDS: NodeLinkFieldMapping = {
  format: "node-link",
  id: "id",
  kind: "kind",
  label: "name",
  assembly: null,
  position: "center",
  cluster: "community",
  clusterName: "community_name",
  edgeKind: null,
  edgeId: null,
  confidence: null,
  sourceLocation: null,
};

const profile = (name: string, role: FieldRole, more: Partial<FieldProfile> = {}): FieldProfile => ({
  name,
  type: "string",
  distinct: 5,
  nullRate: 0,
  role,
  ...more,
});

describe("defaultFieldRole", () => {
  it.each<[string, FieldProfile, MappingFieldRole]>([
    ["the Mapping's label field is the Name", profile("name", "category"), "name"],
    ["a field called label is the Name", profile("label", "other"), "name"],
    ["the position is the Place", profile("position", "other", { type: "array" }), "place"],
    ["a field in the position role is the Place", profile("spot", "position", { type: "array" }), "place"],
    ["the Mapping's cluster field groups", profile("community", "category", { type: "number" }), "group"],
    ["the cluster's name field is just kept", profile("community_name", "category"), "keep"],
    ["a category with one value is just kept", profile("colour", "category", { distinct: 1 }), "keep"],
    ["a true/false category is just kept", profile("done", "category", { type: "boolean", distinct: 2 }), "keep"],
    ["a numeric category is a Measure", profile("degree", "category", { type: "number" }), "measure"],
    ["any other category groups", profile("colour", "category"), "group"],
    ["an id is the Id", profile("uid", "id"), "id"],
    ["a number is a Measure", profile("volume", "number", { type: "number" }), "measure"],
    ["a path is a Folder path", profile("file", "path"), "path"],
    ["text is a Description", profile("notes", "text"), "description"],
    ["a reference points at", profile("parent", "reference"), "reference"],
    ["another label is the Name", profile("title", "label"), "name"],
    ["anything else is just kept", profile("blob", "other", { type: "object" }), "keep"],
  ])("%s", (_name, field, role) => {
    expect(defaultFieldRole(field, FIELDS)).toBe(role);
  });
});

describe("mappingFieldRoles", () => {
  it("gives every kind's fields their first guess, keyed as the files name them", () => {
    const mapping = inferMapping(files());
    const roles = mappingFieldRoles(mapping, parseGraphFiles(files()).blueprint);
    expect(Object.keys(roles).sort()).toEqual(["Part", "Part group"]);
    // The place is read from the file's own `center`, which the Dataset calls `position`.
    expect(roles.Part).toMatchObject({ name: "name", center: "place", degree: "keep", volume: "measure", id: "id" });
    expect(roles.Part).not.toHaveProperty("position");
    expect(roles["Part group"]).toMatchObject({ name: "name", solidIndex: "measure", id: "id" });
  });

  it("takes the readings' roles over the first guesses, and keeps one Name and one Place per kind", () => {
    const mapping: Mapping = {
      ...inferMapping(files()),
      readings: {
        kinds: [
          {
            kind: "Part",
            rename: "Component",
            roles: { part_name: "name", fastener_predicted_label: "group", volume: "hide", solidIndex: "place" },
          },
        ],
        relations: [],
      },
    };
    const roles = mappingFieldRoles(mapping, applyMapping(mapping, files()).blueprint);
    // Keyed by the kind as the files name it, not as it is shown.
    expect(Object.keys(roles).sort()).toEqual(["Part", "Part group"]);
    expect(roles.Part).toMatchObject({
      part_name: "name",
      fastener_predicted_label: "group",
      volume: "hide",
      solidIndex: "place",
      name: "keep",
      degree: "keep",
    });
    expect(roles.Part).not.toHaveProperty("center", "place");
    expect(roles["Part group"]).toMatchObject({ name: "name" });
  });
});

describe("mappingFieldRoles on Graphify's reading", () => {
  const fixture = (name: string): unknown =>
    JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8")) as unknown;

  it("shows its stored corrections, and first guesses for the rest", () => {
    const mapping = fixture("graphify-mapping.json") as Mapping;
    const result = applyMapping(mapping, [{ name: "graph.json", json: fixture("graphify-obsidian-library-linker.json") }]);
    const roles = mappingFieldRoles(mapping, result.blueprint);
    expect(roles.code).toEqual({
      id: "hide",
      file_type: "hide",
      label: "name",
      community: "group",
      community_name: "keep",
      source_file: "path",
      source_location: "keep",
    });
    // Unstored, so read as the data suggests: a few repeated values group a concept.
    expect(roles.concept?.source_location).toBe("group");
  });
});

describe("blueprintRoleOf", () => {
  it("gives the Blueprint role for each of the nine roles a field keeps", () => {
    const roles = ["name", "group", "place", "measure", "path", "description", "reference", "id", "keep"] as const;
    expect(Object.fromEntries(roles.map((role) => [role, blueprintRoleOf(role)]))).toEqual({
      name: "label",
      group: "category",
      place: "position",
      measure: "number",
      path: "path",
      description: "text",
      reference: "reference",
      id: "id",
      keep: "other",
    });
  });
});
