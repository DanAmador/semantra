import { DATASETS_COPY, fillMessage } from "./datasetsCopy";

import { parseGraphText, type SizedGraphFile } from "@/entities/query/lib/importedConnector/readTasks";
import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import { rereadImportedDataset, type RereadResult } from "@/features/datasets/model/rereadDataset";

/**
 * Stacking files onto an imported Dataset (#88): files dropped onto its row are read the way an
 * import reads a file (the Dataset's connector says which extensions and how large, then the
 * text is parsed as JSON), and the Dataset is read again in place with them added
 * (`rereadImportedDataset`), so it keeps its id and the Scene's queries.
 */

/** A dropped file that could not be read. `message` is ready to show on the row. */
export class StackFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StackFileError";
  }
}

const readOne = async (file: File, connectorId: ConnectorId | undefined): Promise<SizedGraphFile> => {
  const fileImport = connectorId ? connectorRegistry.get(connectorId)?.fileImport : undefined;
  if (fileImport && !fileImport.extensions.some((extension) => file.name.trim().toLowerCase().endsWith(extension))) {
    throw new StackFileError(
      fillMessage(DATASETS_COPY.stackWrongType, { file: file.name, extensions: fileImport.extensions.join(", ") }),
    );
  }
  if (fileImport?.maxBytes !== undefined && file.size > fileImport.maxBytes) {
    const size = Math.round(fileImport.maxBytes / (1024 * 1024));
    throw new StackFileError(fillMessage(DATASETS_COPY.stackTooBig, { file: file.name, size }));
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new StackFileError(fillMessage(DATASETS_COPY.stackUnreadable, { file: file.name }));
  }
  try {
    // With its size as dropped, as an import notes it (#204).
    return { name: file.name, json: parseGraphText(file.name, text), bytes: file.size };
  } catch {
    throw new StackFileError(fillMessage(DATASETS_COPY.stackNotJson, { file: file.name }));
  }
};

/** Read dropped files as JSON, in the order dropped. Throws {@link StackFileError}. */
export const readStackedFiles = async (
  files: readonly File[],
  connectorId: ConnectorId | undefined,
): Promise<SizedGraphFile[]> => {
  const read: SizedGraphFile[] = [];
  for (const file of files) read.push(await readOne(file, connectorId));
  return read;
};

/** Stack dropped files onto an imported Dataset: read them, then read the Dataset again with them. */
export const stackFiles = async (
  datasetId: string,
  files: readonly File[],
  connectorId: ConnectorId | undefined,
): Promise<RereadResult> => {
  let addFiles: SizedGraphFile[];
  try {
    addFiles = await readStackedFiles(files, connectorId);
  } catch (error) {
    if (error instanceof StackFileError) return { ok: false, message: error.message };
    throw error;
  }
  return rereadImportedDataset(datasetId, { addFiles });
};
