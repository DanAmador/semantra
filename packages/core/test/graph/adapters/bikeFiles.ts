// Shared by the Mapping tests (graphFiles, mappingReadings, mappingRoles). Lives outside
// `src/` so core's `tsc` build never sees it.

import type { NodeLinkParseResult } from "../../../src/graph/adapters/nodeLink";

/**
 * A toy bike in the shape a CAD exporter writes (owner, 2026-09-28): a liaison graph (parts
 * keyed by mesh index, and their contacts) and a metadata file (the same parts with more
 * measures, and the part groups that hold them). Dropped together, they join on the part
 * index into one graph of kinds, and the id lists become `contains` relations. Made up.
 */

export type Row = Record<string, unknown>;

const PARTS = [
  { index: 0, name: "Frame_^Bike(1)_Bike_Std", center: [0, 0, 0], label: "other" },
  { index: 1, name: "Fork_^Bike(1)_Bike_Std", center: [0, 1, 0], label: "other" },
  { index: 2, name: "Bolt M5_^Bolts_Bike_Std", center: [0, 1, 0.1], label: "bolt" },
  { index: 3, name: "Bolt M5_^Bolts_Bike_Std", center: [0, 1, -0.1], label: "bolt" },
  { index: 5, name: "Crank_^Drive_Bike_Std", label: "other" },
  { index: 6, name: "Chain_^Drive_Bike_Std", center: [-1, 0, 0], label: "other" },
];

export const liaison = (): Row => ({
  schema_version: "1.2.0",
  filename: "Toy Bike",
  nodes: PARTS.map((part) => ({ gltf_index: part.index, part_name: part.name, degree: 1 })),
  edges: [
    { edge_id: "0-1", source: 0, target: 1, contact_type: "physical_contact" },
    { edge_id: "1-2", source: 1, target: 2, contact_type: "interference" },
    { edge_id: "1-3", source: 1, target: 3, contact_type: "interference" },
    { edge_id: "0-5", source: 0, target: 5, contact_type: "physical_contact" },
    { edge_id: "5-6", source: 5, target: 6, contact_type: "clearance" },
  ],
});

export const metadata = (): Row => ({
  assembly_meta_data: { file_name: "Toy Bike", num_parts: 6, num_partGroups: 4 },
  parts: Object.fromEntries(
    PARTS.map((part) => [
      String(part.index),
      {
        gltfIndex: part.index,
        solidIndex: part.index + 2,
        name: part.name,
        volume: 0.001 * (part.index + 1),
        fastener: { predicted_label: part.label, fastener_confidence: 0.9 },
        ...(part.center ? { center: part.center } : {}),
      },
    ]),
  ),
  partGroups: {
    "10": { gltfIndex: 10, solidIndex: 1, name: "Bike(1)^Bike_Std", parts: [0, 1], assemblies: [] },
    "11": { gltfIndex: 11, solidIndex: 4, name: "Bolts^Bike_Std", parts: [2, 3], assemblies: [] },
    "12": { gltfIndex: 12, solidIndex: 7, name: "Drive^Bike_Std", parts: [5, 6], assemblies: [] },
    "13": { gltfIndex: 13, solidIndex: 9, name: "Toy Bike", parts: [], assemblies: [10, 11, 12] },
  },
});

export const files = () => [
  { name: "Toy Bike_liaison_graph.json", json: liaison() },
  { name: "Toy Bike_metadata.json", json: metadata() },
];

/** The liaison file's part records, to edit in a test. */
export const liaisonNodes = (input: ReturnType<typeof files>): Row[] =>
  (input[0]!.json as { nodes: Row[] }).nodes;

/** The metadata file's parts and part groups, keyed by index, to edit in a test. */
export const metadataRecords = (input: ReturnType<typeof files>) =>
  input[1]!.json as { parts: Record<string, Row>; partGroups: Record<string, Row> };

export const nodeById = (result: NodeLinkParseResult, id: string) => {
  const node = result.payload.nodes.find((entry) => entry.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node;
};

export const linksOf = (result: NodeLinkParseResult, type: string) =>
  result.payload.links
    .filter((link) => link.type === type)
    .map((link) => `${link.source}>${link.target}`)
    .sort();
