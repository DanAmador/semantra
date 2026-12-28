/**
 * Imported files in Supabase Storage (`supabase/migrations/20261006180000_dataset_files.sql`), so
 * a saved Workspace or a share link opens elsewhere with its imported Datasets, and its queries
 * have something to re-run on. A Workspace doc names those Datasets but holds none of their data
 * (AGENTS.md, WorkspaceDocV1: decisions, not data); the row's `datasets` column lists the files.
 *
 * Each file is stored gzipped at `<uid>/<datasetId>/<sha256>.json.gz`: content-addressed, so saving
 * the same files again uploads nothing. Imports nothing of the Scene.
 */
import type { Mapping } from "@semantra/core";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendRequest } from "@/shared/api/network";

/** Private, owner-only: saved Workspaces. */
export const WORKSPACE_FILES_BUCKET = "workspace-files";
/** Public read: share links. Only a signed-in Account uploads. */
export const SHARED_FILES_BUCKET = "shared-files";

/** The buckets' `file_size_limit`, checked on the gzipped bytes before the upload. */
export const MAX_STORED_FILE_BYTES = 50 * 1024 * 1024;

export interface StoredDatasetFile {
  name: string;
  /** Where it is in the bucket. */
  path: string;
  /** Its size as dropped, when noted (#204). */
  bytes?: number;
}

/**
 * One imported Dataset as a row keeps it: which files, in the Mapping's order, and how they were
 * read, so reading them again gives the Dataset back under its own id, corrections included.
 */
export interface StoredDataset {
  /** The Dataset's id, which is also its Scene source id: the doc's queries name it. */
  id: string;
  name: string;
  fileMapping: Mapping;
  readWith: { id: string; name: string } | null;
  readFresh?: true;
  files: StoredDatasetFile[];
  /**
   * A folder's file opened under its file node (065): the folder's Dataset (saved with it, by its id) and
   * the file's path, so it is read back tied to that node and its bridges come back.
   */
  openedFrom?: { datasetId: string; path: string; with?: string[] };
}

/** A file that could not be stored or read back, with the sentence the visitor reads. */
export class DatasetFileError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DatasetFileError";
  }
}

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

const sha256 = async (text: string): Promise<string> =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/**
 * The Blob carries its own type: storage-js sends a Blob as a multipart part typed by `blob.type`
 * and ignores `contentType`, and the buckets take `application/gzip` only. An untyped Blob was
 * refused, so every upload failed.
 */
const GZIP_TYPE = "application/gzip";

const gzip = async (text: string): Promise<Blob> =>
  new Blob(
    [await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()],
    { type: GZIP_TYPE },
  );

const gunzip = (blob: Blob): Promise<string> =>
  new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();

/** Storage answers 409 (or says "already exists") when the content-addressed file is there. */
const alreadyThere = (error: { message?: string; statusCode?: string | number }): boolean =>
  String(error.statusCode ?? "") === "409" || /already exists|duplicate/i.test(error.message ?? "");

/** Uploads one file's text, unless the same content is already stored; returns its path. */
export const storeFileText = async (
  client: SupabaseClient,
  bucket: string,
  userId: string,
  datasetId: string,
  text: string,
): Promise<string> => {
  const path = `${userId}/${datasetId}/${await sha256(text)}.json.gz`;
  const body = await gzip(text);
  if (body.size > MAX_STORED_FILE_BYTES) {
    throw new DatasetFileError(
      `An imported file is too large to save (${Math.round(body.size / 1024 / 1024)} MB compressed; limit 50 MB).`,
    );
  }
  let result: { error: ({ message?: string; statusCode?: string | number } & Error) | null };
  try {
    result = await client.storage.from(bucket).upload(path, body, { contentType: GZIP_TYPE, upsert: false });
  } catch (cause) {
    throw new DatasetFileError("Couldn't upload the imported files. Try again in a moment.", { cause });
  }
  if (result.error && !alreadyThere(result.error)) {
    // What Storage said, for whoever is debugging; the visitor reads the sentence.
    console.debug("[dataset-files] upload refused", path, result.error);
    throw new DatasetFileError("Couldn't upload the imported files. Try again in a moment.", { cause: result.error });
  }
  return path;
};

/** Reads a private file back (saved Workspaces), with the signed-in client. */
export const readPrivateFileText = async (client: SupabaseClient, path: string): Promise<string> => {
  const { data, error } = await client.storage.from(WORKSPACE_FILES_BUCKET).download(path);
  if (error || !data) throw new DatasetFileError("Couldn't download an imported file.", { cause: error });
  return gunzip(data);
};

/** Reads a share link's file back from the public bucket: no session needed. */
export const readSharedFileText = async (client: SupabaseClient, path: string): Promise<string> => {
  const { publicUrl } = client.storage.from(SHARED_FILES_BUCKET).getPublicUrl(path).data;
  const response = await sendRequest(publicUrl);
  if (!response.ok) throw new DatasetFileError(`Couldn't download an imported file (${response.status}).`);
  return gunzip(await response.blob());
};

/** A row's `datasets` column as this build reads it: anything malformed is left out. */
export const parseStoredDatasets = (raw: unknown): StoredDataset[] =>
  Array.isArray(raw)
    ? raw.filter(
        (entry): entry is StoredDataset =>
          typeof entry === "object" &&
          entry !== null &&
          typeof (entry as StoredDataset).id === "string" &&
          typeof (entry as StoredDataset).name === "string" &&
          typeof (entry as StoredDataset).fileMapping === "object" &&
          Array.isArray((entry as StoredDataset).files) &&
          (entry as StoredDataset).files.every((file) => typeof file?.path === "string" && typeof file.name === "string"),
      )
    : [];
