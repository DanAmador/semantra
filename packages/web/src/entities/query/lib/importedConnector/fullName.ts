import { IMPORTED_DATASET_PROPERTY } from "./datasetGraph";
import { getImportedDataset } from "./datasetStore";

/**
 * An imported node's full name, when its label is only part of it (#138): a CAD part named
 * `Bolt M5_^Bolts_Bike_Std` is labelled `Bolt M5_`, cut at `^`, and its Name field keeps the
 * whole. The Name field is its kind's (a reading's Name, else the Mapping's label field); nothing
 * when the node is not imported, has no such field, or is labelled by it whole.
 */
export const importedFullName = (node: {
  label?: string | null;
  type?: string | null;
  properties?: Readonly<Record<string, unknown>> | null;
}): string | undefined => {
  const datasetId = node.properties?.[IMPORTED_DATASET_PROPERTY];
  if (typeof datasetId !== "string") return undefined;
  const dataset = getImportedDataset(datasetId);
  if (!dataset) return undefined;
  const reading = dataset.fileMapping.readings.kinds.find((entry) => (entry.rename ?? entry.kind) === (node.type ?? ""));
  const named = Object.entries(reading?.roles ?? {}).find(([, role]) => role === "name")?.[0];
  const field = named ?? dataset.mapping.label;
  const value = field === null ? undefined : node.properties?.[field];
  return typeof value === "string" && value.trim() !== "" && value !== node.label ? value : undefined;
};
