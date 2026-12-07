import type { DatasetCardModel } from "./overviewModel";

/** More Datasets than this and a filter appears above them (#219). */
export const FILTER_ABOVE = 8;

export const FILTER_COPY = {
  label: "Filter Datasets",
  placeholder: "Filter Datasets by name",
  none: "No Dataset matches “{text}”.",
} as const;

/** The Datasets whose name has the text in it, any case; all of them for no text. */
export const filterDatasets = <T extends Pick<DatasetCardModel, "name">>(datasets: readonly T[], text: string): T[] => {
  const needle = text.trim().toLowerCase();
  return needle === "" ? [...datasets] : datasets.filter((dataset) => dataset.name.toLowerCase().includes(needle));
};
