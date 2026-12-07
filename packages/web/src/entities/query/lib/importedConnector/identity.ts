/**
 * Identity for imported datasets. A dataset's id is also its scene source id, and every
 * scene node/edge id is namespaced under it, so two imported files can never collide
 * with each other or with another connector's ids. Named constructors and one parser:
 * no ad-hoc string surgery on these ids anywhere else (AGENTS.md rule 10).
 *
 * An import names the dataset by its files' content ({@link importedDatasetId}). A re-read is
 * the one exception: when files are stacked onto a dataset or its Mapping is corrected
 * (`features/datasets/model/rereadDataset.ts`), it keeps the id it had, though its content
 * changed. That is deliberate: node ids (`${datasetId}:${rawId}`) and every Scene query bound
 * to the dataset survive the correction, so a node whose raw id is still read keeps its scene
 * id. The cost: within one session, the id no longer tells two reads of the same files apart,
 * and importing those files again lands on the dataset as it was read again. Datasets and
 * their corrections last for the session only, so after a reload an id names its files'
 * content again.
 */

/** Branded id of an imported dataset; doubles as its scene source id. */
export type ImportedDatasetId = string & { readonly __brand: "ImportedDatasetId" };

const DATASET_ID_PREFIX = "imported-";
const DATASET_ID_RE = /^imported-[a-z0-9-]+$/;
const SCENE_ID_SEPARATOR = ":";

export const isImportedDatasetId = (value: unknown): value is ImportedDatasetId =>
  typeof value === "string" && DATASET_ID_RE.test(value);

/**
 * The name people see: the file name without folders, `.json` (or `.ndjson`, a Lean proof map), and
 * Graphify's conventional `.graph` infix (`obsidian-library-linker.graph.json` -> `obsidian-library-linker`).
 */
export const fileStem = (fileName: string): string => {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const withoutJson = base.replace(/\.(nd)?json$/i, "");
  const withoutGraph = withoutJson.replace(/(.)\.graph$/i, "$1");
  return withoutGraph || withoutJson || base || "graph";
};

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "") || "graph";

/** FNV-1a over the text: cheap, stable, and enough to tell two files with one name apart. */
const contentHash = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
};

/**
 * Deterministic per (name, content): importing the same file twice lands on the same
 * dataset (idempotent), while a changed file with the same name gets its own id. A
 * re-read keeps this id although the content changes (see the exception above).
 */
export const importedDatasetId = (fileName: string, text: string): ImportedDatasetId =>
  `${DATASET_ID_PREFIX}${slug(fileStem(fileName))}-${contentHash(text)}` as ImportedDatasetId;

/**
 * A folder's file opened under its file node (065): the folder's Dataset and the file's path are hashed
 * with the text, so the same file dropped on its own stays another Dataset, and opening it again under
 * the same node lands on the one it opened.
 */
export const openedDatasetId = (
  fileName: string,
  text: string,
  openedFrom: { datasetId: string; path: string },
): ImportedDatasetId => importedDatasetId(fileName, `${openedFrom.datasetId}\u0000${openedFrom.path}\u0000${text}`);

/** Scene id of a node (or edge) whose id in the imported file is `rawId`. */
export const importedSceneId = (datasetId: ImportedDatasetId, rawId: string): string =>
  `${datasetId}${SCENE_ID_SEPARATOR}${rawId}`;

/** Inverse of {@link importedSceneId}; `null` for any id that isn't one. */
export const parseImportedSceneId = (
  sceneId: string,
): { datasetId: ImportedDatasetId; rawId: string } | null => {
  const at = sceneId.indexOf(SCENE_ID_SEPARATOR);
  if (at <= 0) return null;
  const datasetId = sceneId.slice(0, at);
  const rawId = sceneId.slice(at + SCENE_ID_SEPARATOR.length);
  if (!isImportedDatasetId(datasetId) || rawId.length === 0) return null;
  return { datasetId, rawId };
};
