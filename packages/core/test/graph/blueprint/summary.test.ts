// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.
import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  READY_MAPPINGS,
  readGraphFiles as readWith,
  readyMappingById as byIdIn,
} from "../../../src/graph/adapters/readyMappings";
import { inferBlueprint, type BlueprintGraph, type BlueprintNode } from "../../../src/graph/blueprint/inferBlueprint";
import { summarizeBlueprint } from "../../../src/graph/blueprint/summary";
import { readVault } from "../../../src/graph/vault/readVault";
import { files as bikeFiles } from "../adapters/bikeFiles";
import { loadVaultFixture } from "../vault/loadVaultFixture";

/** A Blueprint summary (#193): what a Ready mapping keeps of the Dataset it was made on. */

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8")) as unknown;

// The official Connectors' Ready mappings, core's default. A private Connector's summary is tested in
// its own package (#192).
const SHIPPED = READY_MAPPINGS;
const readGraphFiles = (files: Parameters<typeof readWith>[0]) => readWith(files, SHIPPED);
const readyMappingById = (id: string) => byIdIn(id, SHIPPED);

const node = (id: string, kind: string | null, fields: Record<string, unknown> = {}): BlueprintNode => ({
  id,
  kind,
  fields: { id, ...fields },
});
const link = (source: string, target: string, relation: string | null) => ({ source, target, relation });

/** Two teams of people, some cities, and a note without a kind. */
const office = (): BlueprintGraph => ({
  nodes: [
    node("t1", "Team", { name: "Tools" }),
    node("t2", "Team", { name: "Sales" }),
    node("p1", "Person", { name: "Ada", salary: 10 }),
    node("p2", "Person", { name: "Ben", salary: 12 }),
    node("p3", "Person", { name: "Cy", salary: 9 }),
    node("c1", "City", { name: "Ulm" }),
    node("n1", null, { text: "a note" }),
  ],
  links: [
    link("t1", "p1", "contains"),
    link("t1", "p2", "contains"),
    link("t2", "p3", "contains"),
    link("p1", "p2", "depends_on"),
    link("p3", "c1", "depends_on"),
    link("p1", "p3", "similar_to"),
    link("c1", "p2", "similar_to"),
    link("n1", "p1", null),
  ],
});

/** What each relation means, said outright, so no test here leans on what the links' shape suggests. */
const MEANINGS = {
  relationCharacters: { contains: "containment", depends_on: "dependency", similar_to: "similarity", "": "unknown" },
} as const;

const officeSummary = () => summarizeBlueprint(inferBlueprint(office(), MEANINGS));

describe("summarizeBlueprint", () => {
  it("keeps the kinds and the relations between them, each with its character and the kinds at either end", () => {
    expect(officeSummary()).toEqual({
      kinds: [{ name: "" }, { name: "City" }, { name: "Person" }, { name: "Team" }],
      relations: [
        { name: "", character: "unknown", pairs: [{ from: "", to: "Person" }] },
        { name: "contains", character: "containment", parentEnd: "source", pairs: [{ from: "Team", to: "Person" }] },
        {
          name: "depends_on",
          character: "dependency",
          pairs: [
            { from: "Person", to: "City" },
            { from: "Person", to: "Person" },
          ],
        },
        // No direction: each pair once, its kinds in name order, however the links were stored.
        {
          name: "similar_to",
          character: "similarity",
          pairs: [
            { from: "City", to: "Person" },
            { from: "Person", to: "Person" },
          ],
        },
      ],
    });
  });

  it("keeps which end of a containment is the parent", () => {
    const blueprint = inferBlueprint(
      {
        nodes: [node("a", "Employee"), node("b", "Employee"), node("m", "Manager")],
        links: [link("a", "m", "part_of"), link("b", "m", "part_of")],
      },
      { relationCharacters: { part_of: "containment" }, parentEnds: { part_of: "target" } },
    );
    expect(summarizeBlueprint(blueprint).relations).toEqual([
      { name: "part_of", character: "containment", parentEnd: "target", pairs: [{ from: "Employee", to: "Manager" }] },
    ]);
  });

  it("keeps a character the data cannot tell", () => {
    const blueprint = inferBlueprint(
      { nodes: [node("a", "Part"), node("b", "Part")], links: [link("a", "b", "clearance")] },
      { linkDirection: "arbitrary" },
    );
    expect(summarizeBlueprint(blueprint).relations).toEqual([
      { name: "clearance", character: "unknown", pairs: [{ from: "Part", to: "Part" }] },
    ]);
  });

  it("has no counts, no fields and no ids: only the names of kinds and relations", () => {
    const summary = officeSummary();
    const keys = new Set<string>();
    const values = new Set<unknown>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === "object" && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
      } else values.add(value);
    };
    walk(summary);
    expect([...keys].sort()).toEqual(["character", "from", "kinds", "name", "pairs", "parentEnd", "relations", "to"]);
    // Every value is a kind's name, a relation's name, a character or a parent end.
    expect([...values].every((value) => typeof value === "string")).toBe(true);
    for (const id of office().nodes.map((entry) => entry.id)) expect(values.has(id)).toBe(false);
    for (const name of ["Ada", "Ulm", "salary"]) expect(JSON.stringify(summary)).not.toContain(name);
  });

  it("is in name order, whatever order the nodes and links came in and however many there are", () => {
    const graph = office();
    const shuffled: BlueprintGraph = {
      // Cities now outnumber people: a Blueprint lists them first, a summary does not.
      nodes: [node("c2", "City"), node("c3", "City"), node("c4", "City"), node("c5", "City"), ...[...graph.nodes].reverse()],
      links: [...graph.links].reverse(),
    };
    const blueprint = inferBlueprint(shuffled, MEANINGS);
    expect(blueprint.kinds[0]?.name).toBe("City");
    expect(summarizeBlueprint(blueprint)).toEqual(officeSummary());
    expect(JSON.stringify(summarizeBlueprint(blueprint))).toBe(JSON.stringify(officeSummary()));
  });

  it("is plain data, and leaves the Blueprint as it was", () => {
    const blueprint = inferBlueprint(office(), MEANINGS);
    const before = JSON.stringify(blueprint);
    const summary = summarizeBlueprint(blueprint);
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
    expect(JSON.stringify(blueprint)).toBe(before);
  });

  it("is empty for an empty Blueprint", () => {
    expect(summarizeBlueprint(inferBlueprint({ nodes: [], links: [] }))).toEqual({ kinds: [], relations: [] });
  });
});

describe("the summaries the shipped ready mappings carry", () => {
  const graphify = () => readGraphFiles([{ name: "graph.json", json: fixture("graphify-obsidian-library-linker.json") }]);

  it("Graphify's is its sample graph's Blueprint, in summary", () => {
    const read = graphify();
    expect(read.readWith?.id).toBe("graphify");
    expect(readyMappingById("graphify")!.summary).toEqual(summarizeBlueprint(read.result.blueprint));
  });

  it("GitHub's is a small repository's Blueprint, in summary, its containment running repository to commit", () => {
    const read = readGraphFiles([{ name: "acme-rocket.github.json", json: fixture("github-bundle.json") }]);
    expect(read.readWith?.id).toBe("github");
    expect(readyMappingById("github")!.summary).toEqual(summarizeBlueprint(read.result.blueprint));
  });

  it("the Corpus Connector's is a small corpus's Blueprint, in summary, a Source containing its Texts", () => {
    const read = readGraphFiles([{ name: "mini.json", json: fixture("corpus-mini.json") }]);
    expect(read.readWith?.id).toBe("corpus");
    expect(readyMappingById("corpus")!.summary).toEqual(summarizeBlueprint(read.result.blueprint));
  });

  it("Obsidian's is the wayfinder vault's Blueprint, in summary, a folder containing its notes", () => {
    const bundle = readVault("Second Brain", loadVaultFixture("wayfinder"));
    const read = readGraphFiles([{ name: "Second Brain.vault.json", json: bundle }]);
    expect(read.readWith?.id).toBe("obsidian");
    expect(readyMappingById("obsidian")!.summary).toEqual(summarizeBlueprint(read.result.blueprint));
  });

});
