import type { GraphFile } from "@semantra/core";

/**
 * The made-up toy bike of core's Mapping tests (`packages/core/test/graph/adapters/bikeFiles.ts`),
 * in the shape a CAD exporter writes: a liaison graph (parts keyed by mesh index, and their
 * contacts) and a metadata file (the same parts with more measures, and the part groups that
 * hold them). Read together, they join on the part index: 6 Part and 4 Part group nodes.
 */

const PARTS = [
  { index: 0, name: "Frame_^Bike(1)_Bike_Std", center: [0, 0, 0], label: "other" },
  { index: 1, name: "Fork_^Bike(1)_Bike_Std", center: [0, 1, 0], label: "other" },
  { index: 2, name: "Bolt M5_^Bolts_Bike_Std", center: [0, 1, 0.1], label: "bolt" },
  { index: 3, name: "Bolt M5_^Bolts_Bike_Std", center: [0, 1, -0.1], label: "bolt" },
  { index: 5, name: "Crank_^Drive_Bike_Std", label: "other" },
  { index: 6, name: "Chain_^Drive_Bike_Std", center: [-1, 0, 0], label: "other" },
];

/** The raw ids of the parts and of the part groups. */
export const PART_IDS = PARTS.map((part) => String(part.index));
export const PART_GROUP_IDS = ["10", "11", "12", "13"];

export const bikeLiaison = (): GraphFile => ({
  name: "Toy Bike_liaison_graph.json",
  json: {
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
  },
});

/**
 * The liaison graph as a full export writes it (#189): each part at its own `center_world`, the
 * Crank too, whose centre the metadata leaves out. Dropped with the metadata, the export's centre
 * is read first and the metadata's `center` fills in.
 */
export const bikeFullLiaison = (): GraphFile => {
  const file = bikeLiaison();
  const json = file.json as { nodes: Record<string, unknown>[] };
  json.nodes.forEach((node, index) => {
    node.center_world = PARTS[index]!.center ?? [1, 0, 0];
  });
  return file;
};

export const bikeMetadata = (): GraphFile => ({
  name: "Toy Bike_metadata.json",
  json: {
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
  },
});

/** A file as a drop or the file picker hands it to an import. */
export const asDroppedFile = (file: GraphFile): { name: string; text: string } => ({
  name: file.name,
  text: JSON.stringify(file.json),
});
