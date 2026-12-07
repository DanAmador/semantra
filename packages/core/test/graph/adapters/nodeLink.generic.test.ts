// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { NodeLinkParseError, parseNodeLink } from "../../../src/graph/adapters/nodeLink";

/**
 * Generic node-link detection (#132): a file that is not Graphify says nothing about which
 * field is the id or the label, so the parser works them out from the data. Every fixture
 * here is made up.
 */

type Row = Record<string, unknown>;

const nodeById = (result: ReturnType<typeof parseNodeLink>, id: string) => {
  const node = result.payload.nodes.find((entry) => entry.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node;
};

const fieldRole = (result: ReturnType<typeof parseNodeLink>, name: string) =>
  result.blueprint.fields.find((field) => field.name === name)?.role;

// A toy bike in the shape a CAD contact exporter writes: parts keyed by a mesh index, each
// with its full `part^assembly` name, mesh measures, a centroid and a copy of its contacts.
const PARTS: ReadonlyArray<{ index: number; name: string; at: [number, number, number] }> = [
  { index: 0, name: "Frame_^Bike(1)_Bike_Standard", at: [0, 0, 0] },
  { index: 1, name: "Fork_^Bike(1)_Bike_Standard", at: [1, 0.5, 0] },
  { index: 2, name: "Front Wheel_^Wheels_Bike_Standard", at: [2, 0, 0] },
  { index: 3, name: "Rear Wheel_^Wheels_Bike_Standard", at: [-1, 0, 0] },
  { index: 5, name: "hex bolt M5 x 10^Fasteners_Front_Bike_Standard", at: [1, 0.6, 0.1] },
  { index: 6, name: "hex bolt M5 x 10^Fasteners_Front_Bike_Standard", at: [1, 0.6, -0.1] },
  { index: 9, name: "Crank_^Drive_Bike_Standard", at: [0, -0.3, 0] },
  { index: 12, name: "Chain_^Drive_Bike_Standard", at: [-0.5, -0.3, 0] },
];
const CONTACTS: ReadonlyArray<[number, number, string]> = [
  [0, 1, "physical_contact"],
  [1, 2, "interference"],
  [0, 3, "interference"],
  [1, 5, "interference"],
  [1, 6, "interference"],
  [0, 9, "physical_contact"],
  [9, 12, "clearance"],
  [3, 12, "physical_contact"],
];
const CONTACT_CODES: Record<string, number> = { clearance: 1, physical_contact: 2, interference: 3 };

const contactsOf = (index: number) =>
  CONTACTS.filter(([source, target]) => source === index || target === index);

const bikePart = (part: (typeof PARTS)[number], withCentroid: boolean): Row => ({
  gltf_index: part.index,
  identifier: `0000${part.index}_part-${part.index * 7}`,
  part_name: part.name,
  mesh_stats: { num_vertices: 100 + part.index, volume_m3: 0.001 * (part.index + 1) },
  degree: contactsOf(part.index).length,
  connected_edges: contactsOf(part.index).map(([source, target, kind]) => ({
    edge_id: `${source}-${target}`,
    neighbor: source === part.index ? target : source,
    contact_type: kind,
  })),
  ...(withCentroid ? { centroid: part.at } : {}),
});

const toyBike = (withCentroid = true) => ({
  schema_version: "1.0.0",
  lean: true,
  filename: "Toy Bike",
  nodes: PARTS.map((part) => bikePart(part, withCentroid)),
  edges: CONTACTS.map(([source, target, kind]) => ({
    edge_id: `${source}-${target}`,
    source,
    target,
    contact_type: kind,
    contact_code: CONTACT_CODES[kind],
    min_distance_m: 0,
    penetration_depth_m: kind === "interference" ? 0.002 : 0,
    relationship_tags: [],
    confidence: { grade: kind === "clearance" ? "low" : "high", score: kind === "clearance" ? 0.5 : 0.95 },
  })),
  stats: { node_count: PARTS.length, edge_count: CONTACTS.length },
});

describe("a CAD contact graph (parts keyed by mesh index)", () => {
  const result = parseNodeLink(toyBike());

  it("keeps every part and every contact", () => {
    expect(result.stats).toMatchObject({
      nodeCount: 8,
      linkCount: 8,
      skippedNodes: 0,
      danglingLinks: 0,
      duplicateLinks: 0,
    });
    expect(result.payload.nodes.map((node) => node.id)).toEqual([
      "0",
      "1",
      "2",
      "3",
      "5",
      "6",
      "9",
      "12",
    ]);
  });

  it("detects each field's role", () => {
    expect(result.mapping).toEqual({
      format: "node-link",
      id: "gltf_index",
      kind: null,
      label: "part_name",
      assembly: "part_name",
      position: "centroid",
      cluster: null,
      clusterName: null,
      edgeKind: "contact_type",
      edgeId: "edge_id",
      confidence: null,
      sourceLocation: null,
    });
  });

  it("names each part by the text before ^ and keeps the full name", () => {
    expect(nodeById(result, "0").label).toBe("Frame");
    expect(nodeById(result, "2").label).toBe("Front Wheel");
    expect(nodeById(result, "5").label).toBe("hex bolt M5 x 10");
    expect(nodeById(result, "0").properties?.part_name).toBe("Frame_^Bike(1)_Bike_Standard");
  });

  it("gives each part its assembly, less the suffix every assembly shares", () => {
    const assemblies = Object.fromEntries(
      result.payload.nodes.map((node) => [node.id, node.properties?.assembly]),
    );
    expect(assemblies).toEqual({
      "0": "Bike(1)",
      "1": "Bike(1)",
      "2": "Wheels",
      "3": "Wheels",
      "5": "Fasteners_Front",
      "6": "Fasteners_Front",
      "9": "Drive",
      "12": "Drive",
    });
  });

  it("keeps every field, flattened, and leaves out the copied contact list", () => {
    expect(nodeById(result, "9").properties).toEqual({
      gltf_index: 9,
      identifier: "00009_part-63",
      part_name: "Crank_^Drive_Bike_Standard",
      mesh_stats_num_vertices: 109,
      mesh_stats_volume_m3: 0.01,
      degree: 2,
      assembly: "Drive",
      position: [0, -0.3, 0],
    });
    expect(result.stats.droppedNodeFields).toEqual(["connected_edges"]);
    expect(result.stats.droppedLinkFields).toEqual([]);
  });

  it("reads the centroid as each part's position", () => {
    expect(nodeById(result, "1").properties?.position).toEqual([1, 0.5, 0]);
    expect(nodeById(result, "1").properties).not.toHaveProperty("centroid");
    expect(result.stats.positionedNodes).toBe(8);
  });

  it("keeps each contact's kind, id and flattened metadata", () => {
    const contact = result.payload.links.find((link) => link.id === "9-12");
    expect(contact).toEqual({
      id: "9-12",
      source: "9",
      target: "12",
      type: "clearance",
      properties: {
        edge_id: "9-12",
        contact_type: "clearance",
        contact_code: 1,
        min_distance_m: 0,
        penetration_depth_m: 0,
        confidence_grade: "low",
        confidence_score: 0.5,
      },
    });
    expect(result.stats.relationCounts).toEqual({
      physical_contact: 3,
      interference: 4,
      clearance: 1,
    });
  });

  it("takes the file's own name for the dataset", () => {
    expect(result.name).toBe("Toy Bike");
  });

  it("keeps links without a direction: the file does not say it is directed", () => {
    expect(result.directed).toBe(false);
  });

  describe("its Blueprint", () => {
    it("has one relation per contact kind, with counts", () => {
      expect(
        result.blueprint.relations.map((relation) => [relation.name, relation.count, relation.character]),
      ).toEqual([
        ["interference", 4, "unknown"],
        ["physical_contact", 3, "unknown"],
        ["clearance", 1, "unknown"],
      ]);
    });

    it("reads assembly as a category, position as a position, and the id and label fields", () => {
      expect(fieldRole(result, "assembly")).toBe("category");
      expect(fieldRole(result, "position")).toBe("position");
      expect(fieldRole(result, "gltf_index")).toBe("id");
      expect(fieldRole(result, "part_name")).toBe("label");
    });

    it("profiles only the fields the import keeps", () => {
      const kept = new Set(result.payload.nodes.flatMap((node) => Object.keys(node.properties ?? {})));
      expect(result.blueprint.fields.map((field) => field.name).sort()).toEqual([...kept].sort());
    });
  });

  it("opens the same without positions, and says it found none", () => {
    const bare = parseNodeLink(toyBike(false));
    expect(bare.mapping.position).toBeNull();
    expect(bare.stats.positionedNodes).toBe(0);
    expect(nodeById(bare, "1").properties).not.toHaveProperty("position");
    expect(bare.payload.links).toHaveLength(8);
  });
});

describe("the id field", () => {
  it("uses `id` when at least 90% of nodes have one", () => {
    const nodes: Row[] = Array.from({ length: 9 }, (_, index) => ({ id: `n${index}`, index }));
    nodes.push({ index: 9 });
    const result = parseNodeLink({ nodes, links: [{ source: "n0", target: "n1" }] });
    expect(result.mapping.id).toBe("id");
    expect(result.payload.nodes).toHaveLength(9);
    expect(result.stats.skippedNodes).toBe(1);
  });

  it("finds a numeric index field by matching the links' ends", () => {
    const result = parseNodeLink({
      nodes: [
        { mesh: 4, uuid: "a-1", degree: 1 },
        { mesh: 7, uuid: "a-2", degree: 2 },
        { mesh: 11, uuid: "a-3", degree: 1 },
      ],
      links: [
        { source: 4, target: 7 },
        { source: 7, target: 11 },
      ],
    });
    expect(result.mapping.id).toBe("mesh");
    expect(result.payload.nodes.map((node) => node.id)).toEqual(["4", "7", "11"]);
    expect(result.payload.links.map((link) => [link.source, link.target])).toEqual([
      ["4", "7"],
      ["7", "11"],
    ]);
  });

  it("compares ends and values as text: a string end matches a numeric field", () => {
    const result = parseNodeLink({
      nodes: [{ slot: 1 }, { slot: 2 }],
      links: [{ source: "1", target: "2" }],
    });
    expect(result.mapping.id).toBe("slot");
    expect(result.payload.links).toHaveLength(1);
  });

  it("breaks a tie with an id-like name, then the shorter name", () => {
    const tied = parseNodeLink({
      nodes: [
        { num: 1, part_index: 1 },
        { num: 2, part_index: 2 },
      ],
      links: [{ source: 1, target: 2 }],
    });
    expect(tied.mapping.id).toBe("part_index");

    const bothIdLike = parseNodeLink({
      nodes: [
        { node_key: "a", uid: "a" },
        { node_key: "b", uid: "b" },
      ],
      links: [{ source: "a", target: "b" }],
    });
    expect(bothIdLike.mapping.id).toBe("uid");
  });

  it("reads ends given as `{ id }` objects", () => {
    const result = parseNodeLink({
      nodes: [{ key: "left" }, { key: "right" }],
      links: [{ source: { id: "left" }, target: { id: "right" } }],
    });
    expect(result.mapping.id).toBe("key");
    expect(result.payload.links[0]).toMatchObject({ source: "left", target: "right" });
  });

  it("needs a field whose values differ on every node", () => {
    // `group` matches every end but repeats, so it can't tell the nodes apart.
    expect(() =>
      parseNodeLink({
        nodes: [{ group: 1 }, { group: 1 }, { group: 2 }],
        links: [{ source: 1, target: 2 }],
      }),
    ).toThrow(NodeLinkParseError);
  });

  it("throws a plain message when no node field matches the links", () => {
    const parse = () =>
      parseNodeLink({
        nodes: [{ name: "a" }, { name: "b" }],
        links: [{ source: 10, target: 20 }],
      });
    expect(parse).toThrow(NodeLinkParseError);
    expect(parse).toThrow(
      "None of the node fields matches the links' source and target values, so the links can't be connected.",
    );
  });

  it("does not settle for a field matching under 90% of the ends", () => {
    expect(() =>
      parseNodeLink({
        nodes: [{ slot: 1 }, { slot: 2 }, { slot: 3 }],
        // 5 of 6 ends are slots: 83%.
        links: [
          { source: 1, target: 2 },
          { source: 2, target: 3 },
          { source: 3, target: 99 },
        ],
      }),
    ).toThrow(NodeLinkParseError);
  });

  it("takes a field that differs on every node when the file has no links", () => {
    const result = parseNodeLink({ nodes: [{ name: "a" }, { name: "b" }], links: [] });
    expect(result.mapping.id).toBe("name");
    expect(result.payload.nodes.map((node) => node.id)).toEqual(["a", "b"]);
  });

  it("throws when no field tells the nodes apart", () => {
    expect(() => parseNodeLink({ nodes: [{ kind: "a" }, { kind: "a" }], links: [] })).toThrow(
      "None of the node fields has a different value on every node, so the nodes can't be told apart.",
    );
  });

  it("prefers the field the links name over an `id` they never use", () => {
    const result = parseNodeLink({
      nodes: [
        { id: "u-1", index: 0 },
        { id: "u-2", index: 1 },
        { id: "u-3", index: 2 },
      ],
      links: [
        { source: 0, target: 1 },
        { source: 1, target: 2 },
      ],
    });
    expect(result.mapping.id).toBe("index");
    expect(result.payload.links).toHaveLength(2);
  });
});

describe("the label field", () => {
  it("uses label, name or title when nodes have one", () => {
    const result = parseNodeLink({
      nodes: [
        { id: "a", title: "Alpha" },
        { id: "b", title: "Beta" },
      ],
      links: [],
    });
    expect(result.mapping.label).toBe("title");
    expect(result.payload.nodes.map((node) => node.label)).toEqual(["Alpha", "Beta"]);
  });

  it("otherwise picks the most name-like text field", () => {
    const nodes = Array.from({ length: 10 }, (_, index) => ({
      id: index,
      status: index % 2 === 0 ? "open" : "closed",
      code: `00${index}`,
      caption: `Item number ${index}`,
      part_name: `Part ${index % 6}`,
    }));
    const result = parseNodeLink({ nodes, links: [] });
    expect(result.mapping.label).toBe("part_name");
    expect(result.payload.nodes[3]?.label).toBe("Part 3");
  });

  it("ranks by distinct values, then by letters, when no field is name-like", () => {
    const nodes = Array.from({ length: 10 }, (_, index) => ({
      id: index,
      status: index % 2 === 0 ? "open" : "closed",
      code: `00${index}`,
      caption: `Item number ${index}`,
    }));
    const result = parseNodeLink({ nodes, links: [] });
    expect(result.mapping.label).toBe("caption");
  });

  it("needs more than half the values to differ", () => {
    const nodes = Array.from({ length: 10 }, (_, index) => ({
      id: index,
      status: index % 2 === 0 ? "open" : "closed",
    }));
    const result = parseNodeLink({ nodes, links: [] });
    expect(result.mapping.label).toBeNull();
    expect(result.payload.nodes[4]?.label).toBe("4");
  });

  it("never reuses the id field as the label", () => {
    const result = parseNodeLink({
      nodes: [
        { uid: "k-1", note: "first one" },
        { uid: "k-2", note: "second one" },
      ],
      links: [{ source: "k-1", target: "k-2" }],
    });
    expect(result.mapping.id).toBe("uid");
    expect(result.mapping.label).toBe("note");
  });
});

describe("part^assembly names", () => {
  const withNames = (names: readonly string[]) =>
    parseNodeLink({ nodes: names.map((name, index) => ({ id: index, name })), links: [] });

  it("strips the suffix every assembly shares, at an underscore", () => {
    const result = withNames(["Seat_^Top_Asm_Std", "Post_^Top_Asm_Std", "Bolt^Bolts_Low_Asm_Std"]);
    expect(result.payload.nodes.map((node) => [node.label, node.properties?.assembly])).toEqual([
      ["Seat", "Top"],
      ["Post", "Top"],
      ["Bolt", "Bolts_Low"],
    ]);
    expect(result.mapping.assembly).toBe("name");
    expect(result.payload.nodes[0]?.properties?.name).toBe("Seat_^Top_Asm_Std");
  });

  it("never cuts inside a word", () => {
    const result = withNames(["a^foo_bar_X", "b^baz_car_X"]);
    expect(result.payload.nodes.map((node) => node.properties?.assembly)).toEqual([
      "foo_bar",
      "baz_car",
    ]);
  });

  it("keeps an assembly whole when stripping would leave nothing", () => {
    const result = withNames(["a^Base_Std", "b^Top_Std", "c^Std"]);
    expect(result.payload.nodes.map((node) => node.properties?.assembly)).toEqual([
      "Base",
      "Top",
      "Std",
    ]);
  });

  it("keeps a single assembly whole", () => {
    const result = withNames(["a_^Main_Std", "b_^Main_Std"]);
    expect(result.payload.nodes.map((node) => node.properties?.assembly)).toEqual([
      "Main_Std",
      "Main_Std",
    ]);
  });

  it("splits only when at least half the names have a ^", () => {
    const split = withNames(["a^X_S", "b^Y_S", "c", "d"]);
    expect(split.mapping.assembly).toBe("name");
    expect(split.payload.nodes.map((node) => node.label)).toEqual(["a", "b", "c", "d"]);
    expect(split.payload.nodes[2]?.properties).not.toHaveProperty("assembly");

    const unsplit = withNames(["a^X_S", "b", "c", "d"]);
    expect(unsplit.mapping.assembly).toBeNull();
    expect(unsplit.payload.nodes[0]?.label).toBe("a^X_S");
    expect(unsplit.payload.nodes[0]?.properties).not.toHaveProperty("assembly");
  });

  it("marks assembly as a category in the Blueprint", () => {
    const result = withNames(["a^X_S", "b^Y_S"]);
    expect(fieldRole(result, "assembly")).toBe("category");
  });

  it("leaves a file's own assembly field alone", () => {
    const result = parseNodeLink({
      nodes: [
        { id: 0, name: "a^X_S", assembly: "Mine" },
        { id: 1, name: "b^Y_S" },
      ],
      links: [],
    });
    expect(result.payload.nodes.map((node) => node.properties?.assembly)).toEqual(["Mine", "Y"]);
  });
});

describe("keeping every field", () => {
  const only = (node: Row) => parseNodeLink({ nodes: [{ id: "a", ...node }], links: [] });

  it("keeps text, numbers and true/false", () => {
    expect(only({ size: 3, ok: true, tag: "x" }).payload.nodes[0]?.properties).toEqual({
      id: "a",
      size: 3,
      ok: true,
      tag: "x",
    });
  });

  it("flattens nested objects with underscores, however deep", () => {
    const result = only({ mesh: { area: 2, box: { min: 0, max: { z: 9 } } } });
    expect(result.payload.nodes[0]?.properties).toEqual({
      id: "a",
      mesh_area: 2,
      mesh_box_min: 0,
      mesh_box_max_z: 9,
    });
  });

  it("keeps lists of plain values as lists", () => {
    expect(only({ tags: ["red", "big"], sizes: [1, 2] }).payload.nodes[0]?.properties).toMatchObject({
      tags: ["red", "big"],
      sizes: [1, 2],
    });
  });

  it("leaves out lists of objects and names them in the stats", () => {
    const result = parseNodeLink({
      nodes: [
        { id: "a", history: [{ at: 1 }], meta: { refs: [{ id: "b" }] } },
        { id: "b", history: [] },
      ],
      links: [{ source: "a", target: "b", steps: [{ n: 1 }] }],
    });
    expect(result.payload.nodes[0]?.properties).toEqual({ id: "a" });
    expect(result.stats.droppedNodeFields).toEqual(["history", "meta_refs"]);
    expect(result.stats.droppedLinkFields).toEqual(["steps"]);
  });

  it("leaves out lists of lists, such as contact point clouds", () => {
    const result = parseNodeLink({
      nodes: [
        { id: "a", bbox: [[0, 0, 0], [1, 1, 1]] },
        { id: "b" },
      ],
      links: [
        {
          source: "a",
          target: "b",
          diagnostics: { backend: "fcl", contact_points_world: [[0, 1, 2], [3, 4, 5]] },
        },
      ],
    });
    expect(result.payload.nodes[0]?.properties).toEqual({ id: "a" });
    expect(result.payload.links[0]?.properties).toEqual({ diagnostics_backend: "fcl" });
    expect(result.stats.droppedNodeFields).toEqual(["bbox"]);
    expect(result.stats.droppedLinkFields).toEqual(["diagnostics_contact_points_world"]);
  });

  it("drops empty lists and empty values without listing them", () => {
    const result = only({ tags: [], note: null, extra: {} });
    expect(result.payload.nodes[0]?.properties).toEqual({ id: "a" });
    expect(result.stats.droppedNodeFields).toEqual([]);
  });
});

describe("positions", () => {
  const nodesWith = (count: number, place: (index: number) => Row) =>
    Array.from({ length: count }, (_, index) => ({ id: index, ...place(index) }));

  it("reads a centroid list", () => {
    const result = parseNodeLink({
      nodes: nodesWith(3, (index) => ({ centroid: [index, index * 2, index * 3] })),
      links: [],
    });
    expect(result.mapping.position).toBe("centroid");
    expect(result.payload.nodes[2]?.properties?.position).toEqual([2, 4, 6]);
    expect(result.payload.nodes[2]?.properties).not.toHaveProperty("centroid");
    expect(result.stats.positionedNodes).toBe(3);
  });

  it("reads an { x, y, z } object, whatever the name's case", () => {
    const result = parseNodeLink({
      nodes: nodesWith(2, (index) => ({ Location: { x: index, y: 1, z: -1 } })),
      links: [],
    });
    expect(result.mapping.position).toBe("Location");
    expect(result.payload.nodes[1]?.properties?.position).toEqual([1, 1, -1]);
    expect(result.payload.nodes[1]?.properties).not.toHaveProperty("Location_x");
  });

  it("reads x and y on the node itself", () => {
    const result = parseNodeLink({
      nodes: nodesWith(2, (index) => ({ x: index * 10, y: 5, size: 1 })),
      links: [],
    });
    expect(result.mapping.position).toBe("x,y");
    expect(result.payload.nodes[1]?.properties).toEqual({ id: 1, size: 1, position: [10, 5, 0] });
  });

  it("reads x, y and z on the node itself", () => {
    const result = parseNodeLink({
      nodes: nodesWith(2, (index) => ({ x: index, y: 2, z: 3 })),
      links: [],
    });
    expect(result.mapping.position).toBe("x,y,z");
    expect(result.payload.nodes[1]?.properties).toEqual({ id: 1, position: [1, 2, 3] });
  });

  it("puts a 2D position at z = 0", () => {
    const result = parseNodeLink({ nodes: nodesWith(2, () => ({ pos: [4, 5] })), links: [] });
    expect(result.payload.nodes[0]?.properties?.position).toEqual([4, 5, 0]);
  });

  it("needs a position on at least 90% of nodes", () => {
    // 8 of 10 nodes carry a centroid: not enough, so it stays plain metadata.
    const result = parseNodeLink({
      nodes: nodesWith(10, (index) => (index < 8 ? { centroid: [index, 0, 0] } : {})),
      links: [],
    });
    expect(result.mapping.position).toBeNull();
    expect(result.stats.positionedNodes).toBe(0);
    expect(result.payload.nodes[0]?.properties).toEqual({ id: 0, centroid: [0, 0, 0] });
  });

  it("ignores lists that are not 2 or 3 numbers", () => {
    const result = parseNodeLink({
      nodes: nodesWith(2, () => ({ coords: [1, 2, 3, 4] })),
      links: [],
    });
    expect(result.mapping.position).toBeNull();
  });

  it("reads the exporter's `center_world` over a centre every part shares", () => {
    // The owner's full export: each part's place, plus the assembly's own centre on every part.
    const result = parseNodeLink({
      nodes: nodesWith(3, (index) => ({
        assembly_centroid: [9, 9, 9],
        center_world: [index, 0, -index],
        metadata: { assembly_centroid: [9, 9, 9] },
      })),
      links: [],
    });
    expect(result.mapping.position).toBe("center_world");
    expect(result.payload.nodes[2]?.properties).toMatchObject({
      position: [2, 0, -2],
      assembly_centroid: [9, 9, 9],
      metadata_assembly_centroid: [9, 9, 9],
    });
  });

  it("marks position in the Blueprint", () => {
    const result = parseNodeLink({ nodes: nodesWith(2, () => ({ xyz: [1, 2, 3] })), links: [] });
    expect(fieldRole(result, "position")).toBe("position");
  });
});

describe("link kind and metadata", () => {
  const threeNodes = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("uses relation or type when links have one", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [{ source: "a", target: "b", type: "knows", mood: "calm" }],
    });
    expect(result.mapping.edgeKind).toBe("type");
    expect(result.payload.links[0]?.type).toBe("knows");
  });

  it("otherwise takes a short list of text values on the links", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [
        { link_id: "l1", source: "a", target: "b", contact: "touch" },
        { link_id: "l2", source: "b", target: "c", contact: "gap" },
        { link_id: "l3", source: "a", target: "c", contact: "touch" },
      ],
    });
    expect(result.mapping.edgeKind).toBe("contact");
    expect(result.stats.relationCounts).toEqual({ touch: 2, gap: 1 });
  });

  it("does not take a field with more than 12 values as the kind", () => {
    const nodes = Array.from({ length: 14 }, (_, index) => ({ id: index }));
    const links = Array.from({ length: 13 }, (_, index) => ({
      source: index,
      target: index + 1,
      note: `step ${index}`,
    }));
    const result = parseNodeLink({ nodes, links });
    expect(result.mapping.edgeKind).toBeNull();
    expect(result.payload.links[0]?.properties?.note).toBe("step 0");
  });

  it("does not take a field most links lack as the kind", () => {
    const nodes = Array.from({ length: 11 }, (_, index) => ({ id: index }));
    const links = Array.from({ length: 10 }, (_, index) => ({
      source: index,
      target: index + 1,
      ...(index < 8 ? { contact: "touch" } : {}),
    }));
    expect(parseNodeLink({ nodes, links }).mapping.edgeKind).toBeNull();
  });

  it("flattens link metadata", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [{ source: "a", target: "b", confidence: { grade: "high", score: 0.9 } }],
    });
    expect(result.payload.links[0]?.properties).toEqual({
      confidence_grade: "high",
      confidence_score: 0.9,
    });
    expect(result.mapping.confidence).toBeNull();
  });

  it("keeps a text confidence as it is", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [{ source: "a", target: "b", confidence: "INFERRED" }],
    });
    expect(result.mapping.confidence).toBe("confidence");
    expect(result.payload.links[0]?.properties?.confidence).toBe("INFERRED");
    expect(result.stats.confidenceCounts).toEqual({ INFERRED: 1 });
  });

  it("uses the file's own link ids when they are unique", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [
        { id: "first", source: "a", target: "b" },
        { id: "second", source: "a", target: "b" },
      ],
    });
    expect(result.mapping.edgeId).toBe("id");
    expect(result.payload.links.map((link) => link.id)).toEqual(["first", "second"]);
  });

  it("makes link ids when the file's repeat", () => {
    const result = parseNodeLink({
      nodes: threeNodes,
      links: [
        { edge_id: "e", source: "a", target: "b" },
        { edge_id: "e", source: "b", target: "c" },
      ],
    });
    expect(result.mapping.edgeId).toBeNull();
    expect(result.payload.links.map((link) => link.id)).toEqual(["a||b", "b||c"]);
  });

  it("makes link ids when the file's are also node ids", () => {
    const result = parseNodeLink({
      nodes: [{ id: 0 }, { id: 1 }],
      links: [{ id: 0, source: 0, target: 1 }],
    });
    expect(result.mapping.edgeId).toBeNull();
    expect(result.payload.links[0]?.id).toBe("0||1");
  });
});

describe("the dataset name", () => {
  it("reads a root filename, name or title", () => {
    expect(parseNodeLink({ filename: "Rig", name: "x", nodes: [], links: [] }).name).toBe("Rig");
    expect(parseNodeLink({ name: " Rig 2 ", nodes: [], links: [] }).name).toBe("Rig 2");
    expect(parseNodeLink({ title: "Rig 3", nodes: [], links: [] }).name).toBe("Rig 3");
  });

  it("is null when the file names nothing", () => {
    expect(parseNodeLink({ name: "  ", nodes: [], links: [] }).name).toBeNull();
    expect(parseNodeLink({ name: 4, nodes: [], links: [] }).name).toBeNull();
  });
});

describe("direction", () => {
  it("counts direction only when the file says it is directed", () => {
    const nodes = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const links = [
      { source: "a", target: "b", type: "holds" },
      { source: "a", target: "c", type: "holds" },
    ];
    const plain = parseNodeLink({ nodes, links });
    expect(plain.directed).toBe(false);
    expect(plain.blueprint.relations[0]?.character).toBe("unknown");
    const directed = parseNodeLink({ directed: true, nodes, links });
    expect(directed.blueprint.relations[0]?.character).toBe("containment");
  });
});
