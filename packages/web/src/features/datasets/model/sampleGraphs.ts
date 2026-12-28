import { GRAPHIFY_READY_MAPPING, LEAN_READY_MAPPING } from "@semantra/core";

import { GraphImportError, importGraphFile, type ImportedGraph } from "./importGraph";

import { importedConnector } from "@/entities/query/lib/importedConnector";
import { fileStem } from "@/entities/query/lib/importedConnector/identity";
import type { FileImportOptions, ImportedSourceDescriptor } from "@/entities/query/model/connector";
import { sendRequest } from "@/shared/api/network";

/**
 * Sample graphs shipped as static assets under `public/samples/`, fetched only when
 * someone asks for one (never on the /scene boot path) and never through `/api/v1`.
 */
export interface SampleGraph {
  id: string;
  /** Button copy; the node count is the asset's, so it stays true. */
  buttonLabel: string;
  /**
   * The Ready mapping that reads it, by id: the Connector library offers the sample on the entry
   * that carries that mapping (#195), under `entryButtonLabel`, which need not name the Connector again.
   */
  readyMappingId: string;
  entryButtonLabel: string;
  /**
   * The name the Dataset shows (#179): that this is the Graphify sample, and of which codebase.
   * The bare file stem read like something the visitor had imported.
   */
  name: string;
  /**
   * The file's own name. The Dataset's id comes from it and the content, so it never changes: a
   * saved Scene names the sample by that id, and Scenes saved before `name` by its stem.
   */
  fileName: string;
  /** Path under the app's base URL. */
  assetPath: string;
  /** Where the sample comes from, for credits. */
  attribution: string;
}

export const GRAPHIFY_SAMPLE: SampleGraph = {
  id: "obsidian-library-linker",
  buttonLabel: "Try a code graph",
  readyMappingId: GRAPHIFY_READY_MAPPING.id,
  entryButtonLabel: "Try the sample (393 nodes)",
  name: "Graphify sample · obsidian-library-linker",
  fileName: "obsidian-library-linker.graph.json",
  assetPath: "samples/obsidian-library-linker.graph.json",
  attribution:
    "Graphify graph of github.com/msakowski/obsidian-library-linker (Apache-2.0), commit ef466c81",
};

export const MAP_OF_MATH_SAMPLE: SampleGraph = {
  id: "map-of-math",
  buttonLabel: "Map of math",
  readyMappingId: LEAN_READY_MAPPING.id,
  entryButtonLabel: "Map of math (81 areas)",
  name: "Map of math",
  fileName: "map-of-math.json",
  assetPath: "samples/map-of-math.json",
  attribution: "Mathlib 4 (Apache-2.0): 81 overview areas, 1,543 proof-use links and 441 Wikidata-linked theorems",
};

/** Every sample bundled under `public/samples/`. Add a sample here to make scene
 *  restore (#111) recover it automatically after a reload. */
export const SAMPLE_GRAPHS: readonly SampleGraph[] = [GRAPHIFY_SAMPLE, MAP_OF_MATH_SAMPLE];

/**
 * The bundled sample a restored source's display name would have come from, if any.
 * Matches by the name the import gave it, the only identity a restored source binding
 * carries: the sample's own name, or its file stem for Scenes saved before it had one.
 */
export const sampleGraphForSourceName = (sourceName: string): SampleGraph | undefined =>
  SAMPLE_GRAPHS.find((sample) => sample.name === sourceName || fileStem(sample.fileName) === sourceName);

/** The bundled sample the Ready mapping with this id reads, if any. */
export const sampleGraphForReadyMapping = (readyMappingId: string): SampleGraph | undefined =>
  SAMPLE_GRAPHS.find((sample) => sample.readyMappingId === readyMappingId);

/** The asset URL under Vite's base path (`/semantic-graph/` in the static build). */
export const sampleGraphUrl = (sample: SampleGraph, baseUrl: string = import.meta.env.BASE_URL): string =>
  `${baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`}${sample.assetPath}`;

/**
 * A bundled sample has no `File` to say its size: the size of what was fetched stands in, the
 * bytes its text takes on the wire (#204).
 */
const fetchedBytes = (text: string): number => new TextEncoder().encode(text).byteLength;

/**
 * Download a sample and import it like a dropped file. `options.readWith`: read it with that Ready
 * mapping, whatever else fits, as the Connector library's entry that offers it does (#195).
 * Throws {@link GraphImportError}.
 */
export const importSampleGraph = async (
  sample: SampleGraph = GRAPHIFY_SAMPLE,
  fetchImpl: typeof fetch = sendRequest,
  options?: FileImportOptions,
): Promise<ImportedGraph> => {
  let text: string;
  try {
    const response = await fetchImpl(sampleGraphUrl(sample));
    if (!response.ok) throw new Error(String(response.status));
    text = await response.text();
  } catch {
    throw new GraphImportError("The sample graph couldn't be downloaded. Check your connection and try again.");
  }
  return importGraphFile(
    { name: sample.fileName, text, datasetName: sample.name, bytes: fetchedBytes(text) },
    options,
  );
};

/**
 * Re-fetch a bundled sample and re-register it as a session dataset, without
 * attaching it or minting a query (unlike {@link importSampleGraph}). Scene restore
 * (#111) uses this to make a bundled sample's data available again, with the same
 * mapping, before its saved queries restore — so a reload never needs the user to
 * re-import something the app can fetch itself. The dataset id is deterministic on
 * (file name, content), so a byte-identical asset lands back on the exact source id
 * its saved queries already name. Throws on a fetch or parse failure.
 */
export const refetchSampleGraph = async (
  sample: SampleGraph,
  fetchImpl: typeof fetch = sendRequest,
): Promise<ImportedSourceDescriptor> => {
  const response = await fetchImpl(sampleGraphUrl(sample));
  if (!response.ok) throw new Error(String(response.status));
  const text = await response.text();
  return importedConnector.fileImport.importFile({
    name: sample.fileName,
    text,
    datasetName: sample.name,
    bytes: fetchedBytes(text),
  });
};
