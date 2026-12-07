// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.
import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { fitPlaces, inferMapping, parseGraphFiles } from "../../../src/graph/adapters/graphFiles";
import {
  matchReadyMapping as matchWith,
  READY_MAPPINGS as OFFICIAL_READY_MAPPINGS,
  readGraphFiles as readWith,
  readGraphFilesWith,
  readyMappingById as byIdIn,
  shapeOf,
  type ReadyMapping,
} from "../../../src/graph/adapters/readyMappings";

import { files } from "./bikeFiles";

/** Ready mappings (#141): Mappings for files of a known shape, tried before anything is inferred. */

// The official Connectors' Ready mappings, core's default. A private Connector's is tested in its
// own package (#192).
const READY_MAPPINGS: readonly ReadyMapping[] = OFFICIAL_READY_MAPPINGS;
const matchReadyMapping = (files: Parameters<typeof matchWith>[0], ready = READY_MAPPINGS) => matchWith(files, ready);
const readGraphFiles = (files: Parameters<typeof readWith>[0], ready = READY_MAPPINGS) => readWith(files, ready);
const readyMappingById = (id: string, ready = READY_MAPPINGS) => byIdIn(id, ready);

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8")) as unknown;
const graphify = () => [{ name: "graph.json", json: fixture("graphify-obsidian-library-linker.json") }];

describe("the ready mappings that ship", () => {
  it("ship Graphify's reading as the Mapping pinned in the fixtures", () => {
    expect(readyMappingById("graphify")?.mapping).toEqual(fixture("graphify-mapping.json"));
  });

});

describe("matchReadyMapping", () => {
  it("matches Graphify's file by its keys and fields", () => {
    expect(matchReadyMapping(graphify())?.ready.id).toBe("graphify");
  });

  it("matches nothing for a liaison graph alone, or a file of another shape", () => {
    expect(matchReadyMapping([files()[0]!])).toBeNull();
    expect(matchReadyMapping([{ name: "x.json", json: { nodes: [{ id: "a" }], links: [] } }])).toBeNull();
    expect(matchReadyMapping([{ name: "x.json", json: [1, 2, 3] }])).toBeNull();
  });
});

describe("readGraphFiles", () => {
  it("reads a Graphify drop with its ready mapping, and says so", () => {
    const read = readGraphFiles(graphify());
    expect(read.readWith).toEqual({ id: "graphify", name: "Graphify" });
    expect(read.mapping).toBe(readyMappingById("graphify")!.mapping);
    expect(read.result.payload.nodes).toHaveLength(393);
  });

  it("reads files that fit a ready mapping left out of the list as any unknown file, by inference (#191)", () => {
    const [liaison, metadata] = files();
    const read = readGraphFiles([liaison!, metadata!], [readyMappingById("graphify")!]);
    expect(read.readWith).toBeNull();
    expect(read.mapping).toEqual(inferMapping(files()));
    expect(read.result).toEqual(parseGraphFiles(files()));
  });

  it("infers a Mapping for files no ready mapping fits", () => {
    const input = [files()[0]!];
    const read = readGraphFiles(input);
    expect(read.readWith).toBeNull();
    expect(read.mapping).toEqual(inferMapping(input));
    expect(read.result).toEqual(parseGraphFiles(input));
  });

  it("infers instead when a file of the shape is one its ready mapping can't read", () => {
    // Graphify's keys and fields, but the nodes are keyed by `key`, not Graphify's `id`.
    const odd = [
      {
        name: "odd.json",
        json: {
          nodes: [
            { key: "a", label: "A", community: 1, file_type: "code" },
            { key: "b", label: "B", community: 1, file_type: "code" },
          ],
          links: [{ source: "a", target: "b", relation: "calls" }],
        },
      },
    ];
    const read = readGraphFiles(odd);
    expect(read.readWith).toBeNull();
    expect(read.result.payload.nodes.map((node) => node.id)).toEqual(["a", "b"]);
  });
});

describe("readGraphFilesWith (#195)", () => {
  /** One of Your mappings for the CAD files, saved with Part renamed: it would be tried before a Connector's. */
  const saved = (): ReadyMapping => {
    const mapping = { ...inferMapping(files()), readings: { kinds: [{ kind: "Part", rename: "Component", roles: {} }], relations: [] } };
    return { id: "saved:bike", name: "My bike", shape: shapeOf(mapping, files()), mapping };
  };

  it("says the chosen mapping's name as it is written, whatever signs it has", () => {
    const priced: ReadyMapping = { ...readyMappingById("graphify")!, id: "saved:prices", name: "Prices in $$ and $&" };
    expect(() => readGraphFilesWith(files(), priced)).toThrow("These files do not have the shape Prices in $$ and $& reads.");
  });

  it("reads what it can of odd files of the shape, or says why not, and never throws anything else", () => {
    const node = { id: "a", label: "A", community: 1, file_type: "code" };
    const link = { source: "a", target: "a", relation: "calls" };
    const odd: unknown[] = [
      { nodes: { a: node }, links: [link] },
      { nodes: [null, node], links: [link] },
      { nodes: [node], links: { x: link } },
      { nodes: [node], links: [null, link] },
      { nodes: [{ ...node, id: { nested: true } }], links: [link] },
      { nodes: [node, { id: "n0" }, { id: "n1" }], links: [link] },
      { nodes: [node], edges: [link] },
      { nodes: [node], links: [{ source: "a", target: "a" }] },
    ];
    for (const json of odd) {
      try {
        expect(readGraphFilesWith([{ name: "odd.json", json }], readyMappingById("graphify")!).result.payload.nodes.length).toBeGreaterThan(0);
      } catch (error) {
        expect((error as Error).name).toBe("NodeLinkParseError");
      }
    }
  });

  it("reads a GitHub repository with no release and no merged pull request as its repository alone", () => {
    // Most personal repositories: pushed straight to the default branch, never tagged.
    const repository = { id: "repo:octo/notes", name: "octo/notes", description: "", url: "https://github.com/octo/notes", stars: 0, fetchedAt: "2026-10-07T00:00:00Z" };
    const empty = [{ name: "octo-notes.github.json", json: { repository: [repository], releases: [], pulls: [], people: [], commits: [] } }];
    const read = readGraphFilesWith(empty, readyMappingById("github")!);
    expect(read.readWith?.id).toBe("github");
    expect(read.result.payload.nodes.map((node) => node.label)).toEqual(["octo/notes"]);
    expect(readGraphFiles(empty).readWith?.id).toBe("github");
  });

  it("reads a GitHub repository's issues, labels and people, with what links them", () => {
    const bundle = JSON.parse(readFileSync(new URL("../../fixtures/github-bundle.json", import.meta.url), "utf8"));
    const read = readGraphFilesWith([{ name: "acme-rocket.github.json", json: bundle }], readyMappingById("github")!);
    const label = (id: string) => read.result.payload.nodes.find((node) => node.id.endsWith(id))?.label;
    const links = read.result.payload.links.map((link) => `${label(String(link.source))} ${link.type} ${label(String(link.target))}`);
    expect(links).toEqual(
      expect.arrayContaining([
        "Fix fuel leak closes Fuel leaks at launch",
        "Fuel leaks at launch opened by grace",
        "Fuel leaks at launch assigned to linus",
        "Fuel leaks at launch commented on by ada",
        "Fuel leaks at launch labelled bug",
        "Fix fuel leak labelled bug",
        "Fix fuel leak commented on by grace",
        "Add engine assigned to ada",
        "v1.1.0 contains Fuel leaks at launch",
        "Unreleased contains Add a parachute",
      ]),
    );
  });

  it("reads a GitHub repository's milestones and the mentions GitHub records between issues and pull requests", () => {
    const bundle = JSON.parse(readFileSync(new URL("../../fixtures/github-bundle.json", import.meta.url), "utf8"));
    const read = readGraphFilesWith([{ name: "acme-rocket.github.json", json: bundle }], readyMappingById("github")!);
    const label = (id: string) => read.result.payload.nodes.find((node) => node.id.endsWith(id))?.label;
    const links = read.result.payload.links.map((link) => `${label(String(link.source))} ${link.type} ${label(String(link.target))}`);
    expect(links).toEqual(
      expect.arrayContaining([
        "Fuel leaks at launch in milestone Launch",
        "Fix fuel leak in milestone Launch",
        "Fuel leaks at launch mentioned in Add a parachute",
        "Fuel leaks at launch mentioned in Faster countdown",
      ]),
    );
    expect(read.result.payload.nodes.find((node) => node.label === "Launch")?.type).toBe("Milestone");
  });

  it("reads a GitHub bundle fetched before issues were, which has no issues or labels", () => {
    const { issues: _issues, labels: _labels, milestones: _milestones, ...older } = JSON.parse(
      readFileSync(new URL("../../fixtures/github-bundle.json", import.meta.url), "utf8"),
    );
    const read = readGraphFilesWith([{ name: "acme-rocket.github.json", json: older }], readyMappingById("github")!);
    expect(read.result.payload.nodes.some((node) => node.label === "Add engine")).toBe(true);
    expect(read.result.payload.nodes.some((node) => node.label === "Fuel leaks at launch")).toBe(false);
  });

  it("says so when a file of the shape is one the chosen mapping reads nothing from", () => {
    // Graphify's keys and fields, but the nodes are keyed by `key`, not Graphify's `id`.
    const odd = [
      {
        name: "odd.json",
        json: {
          nodes: [{ key: "a", label: "A", community: 1, file_type: "code" }],
          links: [{ source: "a", target: "a", relation: "calls" }],
        },
      },
    ];
    expect(matchReadyMapping(odd)?.ready.id).toBe("graphify");
    expect(() => readGraphFilesWith(odd, readyMappingById("graphify")!)).toThrow(
      "This file does not have the shape Graphify reads.",
    );
  });
});

describe("the Corpus Ready mapping", () => {
  const corpus = () => [{ name: "mini.json", json: fixture("corpus-mini.json") }];

  it("reads a Corpus file: its Texts, Terms, People, Parties and Sources, a Source containing its Texts", () => {
    const read = readGraphFiles(corpus());
    expect(read.readWith?.id).toBe("corpus");
    expect(read.result.blueprint.kinds.map((kind) => kind.name).sort()).toEqual(["Party", "Person", "Source", "Term", "Text"]);
    const label = (id: string) => read.result.payload.nodes.find((node) => node.id === id)?.label;
    const links = read.result.payload.links.map((link) => `${label(String(link.source))} ${link.type} ${label(String(link.target))}`);
    expect(links).toEqual(
      expect.arrayContaining([
        "PRIF Berichte contains Frieden mit Mißhandlern? Sexuelle Gewalt gegen Frauen und Kinder und die (Friedens-)Moral der westlichen Kulturen",
        "Amrehn member of CDU/CSU",
        "Amrehn spoke Amrehn (CDU/CSU), 1978-03-10",
      ]),
    );
    expect(read.result.payload.links.filter((link) => link.type === "contains")).toHaveLength(4);
  });

  it("and Graphify's never read each other's files", () => {
    expect(matchReadyMapping(corpus())?.ready.id).toBe("corpus");
    expect(matchReadyMapping(graphify())?.ready.id).toBe("graphify");
    const { corpus: _header, ...withoutHeader } = fixture("corpus-mini.json") as Record<string, unknown>;
    expect(matchReadyMapping([{ name: "mini.json", json: withoutHeader }])).toBeNull();
  });
});

describe("shapeOf (#145)", () => {
  it("says what the CAD files must have: the keys read, and the fields records are told apart and linked by", () => {
    expect(shapeOf(inferMapping(files()), files())).toEqual([
      { keys: ["nodes", "edges"], fields: { nodes: ["gltf_index"], edges: ["contact_type"] } },
      { keys: ["parts", "partGroups"] },
    ]);
  });

  it("says what a single node-link file must have: its nodes by their id, its links by their kind", () => {
    const input = [{ name: "g.json", json: { nodes: [{ key: "a" }, { key: "b" }], links: [{ source: "a", target: "b", kind: "x" }] } }];
    expect(shapeOf(inferMapping(input), input)).toEqual([
      { keys: ["nodes", "links"], fields: { nodes: ["key"], links: ["kind"] } },
    ]);
  });

  it("gives a saved Mapping a shape its own files fit, so the next drop like them is read with it", () => {
    const mapping = { ...inferMapping(files()), readings: { kinds: [{ kind: "Part", rename: "Component", roles: {} }], relations: [] } };
    const saved = { id: "saved:bike", name: "My bike", shape: shapeOf(mapping, files()), mapping };
    const read = readGraphFiles([...files()].reverse(), [saved, ...READY_MAPPINGS]);
    expect(read.readWith).toEqual({ id: "saved:bike", name: "My bike" });
    expect(read.result.payload.nodes.some((node) => node.type === "Component")).toBe(true);
  });
});
