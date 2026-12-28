/**
 * Workspaces saved to an Account (#219, bare bones): the `workspaces` table, read and written by
 * the browser with the signed-in user's session (`getSupabaseAuth`). RLS keeps each row its owner's
 * (`supabase/migrations/20261006120000_workspaces.sql`); no server route is involved.
 *
 * Imports nothing of the Scene, so the Workspaces page can use it without loading the canvas: the
 * Scene's side serializes the doc and hands it in. The auth client comes through `loadSupabaseAuth`,
 * which a signed-in visitor has already loaded.
 */
import {
  DatasetFileError,
  parseStoredDatasets,
  readPrivateFileText,
  type StoredDataset,
} from "./datasetFileStorage";

import type { WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { loadSupabaseAuth } from "@/shared/auth/loadSupabaseAuth";

const TABLE = "workspaces";

/** Mirrors the table's `pg_column_size(doc) < 524288` check, so the visitor hears it before the trip. */
const MAX_DOC_BYTES = 524288;

export const MAX_WORKSPACE_NAME_LENGTH = 120;

/** One row of the Workspaces list. */
export interface SavedWorkspaceSummary {
  id: string;
  name: string;
  updatedAt: string;
}

export interface SavedWorkspace extends SavedWorkspaceSummary {
  doc: WorkspaceDocV1;
  /** The imported Datasets whose files are stored with it (`datasetFileStorage.ts`). */
  datasets: StoredDataset[];
}

/**
 * Why a call failed, by kind; `message` keeps the raw diagnostic for `console.debug`, and
 * {@link savedWorkspaceErrorMessage} gives the sentence the visitor reads.
 *
 * - `not-configured`: the build names no Supabase project, or the table is missing.
 * - `signed-out`: no Account session in this browser.
 * - `too-large`: the doc is over the cap; the message is our own sentence, sizes included.
 * - `not-found`: no such Workspace for this Account (deleted, or someone else's).
 * - `unavailable`: Supabase could not be reached.
 */
export type SavedWorkspaceErrorKind =
  | "not-configured"
  | "signed-out"
  | "too-large"
  | "not-found"
  | "unavailable"
  | "unknown";

export class SavedWorkspaceError extends Error {
  readonly kind: SavedWorkspaceErrorKind;
  constructor(kind: SavedWorkspaceErrorKind, message: string) {
    super(message);
    this.name = "SavedWorkspaceError";
    this.kind = kind;
  }
}

const FALLBACK = "Something went wrong. Try again in a moment.";

export const savedWorkspaceErrorMessage = (err: unknown): string => {
  // Our own sentences, about the imported files.
  if (err instanceof DatasetFileError) return err.message;
  if (!(err instanceof SavedWorkspaceError)) return FALLBACK;
  switch (err.kind) {
    case "not-configured":
      return "Saving isn't set up in this build.";
    case "signed-out":
      return "Sign in to save Workspaces.";
    case "too-large":
      return err.message;
    case "not-found":
      return "This Workspace couldn't be found. It may have been deleted.";
    case "unavailable":
      return "Couldn't reach the server. Check your connection and try again.";
    case "unknown":
      return FALLBACK;
  }
};

interface SupabaseErrorLike {
  message?: string;
  code?: string;
}

const isTableMissing = ({ code = "", message = "" }: SupabaseErrorLike): boolean =>
  code === "PGRST205" || code === "42P01" || /could not find the table|relation .* does not exist/i.test(message);

const isTransportFailure = (message: string): boolean =>
  /failed to fetch|networkerror|fetch failed|load failed|network request failed/i.test(message);

/** supabase-js resolves with `{ error }` for a database answer AND for a transport failure. */
const classify = (error: SupabaseErrorLike, action: string): SavedWorkspaceError => {
  const message = `${action}: ${error.message ?? "unknown error"}`;
  if (isTableMissing(error)) return new SavedWorkspaceError("not-configured", message);
  if (isTransportFailure(error.message ?? "")) return new SavedWorkspaceError("unavailable", message);
  return new SavedWorkspaceError("unknown", message);
};

/** The signed-in auth client and its user, or a typed error saying why there is none. */
export const accountClient = async () => {
  let client;
  try {
    const { getSupabaseAuth } = await loadSupabaseAuth();
    client = getSupabaseAuth();
  } catch (err) {
    throw new SavedWorkspaceError("unavailable", `Couldn't load sign-in: ${String(err)}`);
  }
  if (!client) throw new SavedWorkspaceError("not-configured", "No Supabase project in this build.");
  const { data } = await client.auth.getSession();
  if (!data.session) throw new SavedWorkspaceError("signed-out", "No Account session.");
  return { client, userId: data.session.user.id };
};

const authedClient = async () => (await accountClient()).client;

const assertDocFits = (doc: WorkspaceDocV1): void => {
  const size = new Blob([JSON.stringify(doc)]).size;
  if (size < MAX_DOC_BYTES) return;
  throw new SavedWorkspaceError(
    "too-large",
    `This Workspace is too large to save (${Math.round(size / 1024)} KB; limit ${Math.round(
      MAX_DOC_BYTES / 1024,
    )} KB). Remove some Datasets or queries and try again.`,
  );
};

const normalizeName = (name: string): string => name.trim().slice(0, MAX_WORKSPACE_NAME_LENGTH);

interface Row {
  id: string;
  name: string;
  updated_at: string;
}

const toSummary = (row: Row): SavedWorkspaceSummary => ({ id: row.id, name: row.name, updatedAt: row.updated_at });

/** Saves a new Workspace to the Account and returns it. */
export const createSavedWorkspace = async (
  name: string,
  doc: WorkspaceDocV1,
  datasets: readonly StoredDataset[] = [],
): Promise<SavedWorkspaceSummary> => {
  assertDocFits(doc);
  const client = await authedClient();
  const { data, error } = await client
    .from(TABLE)
    .insert({ name: normalizeName(name), doc, datasets })
    .select("id, name, updated_at")
    .single<Row>();
  if (error || !data) throw classify(error ?? {}, "Couldn't save the Workspace");
  return toSummary(data);
};

/** Overwrites a saved Workspace's doc: the last save wins. */
export const overwriteSavedWorkspace = async (
  id: string,
  doc: WorkspaceDocV1,
  datasets: readonly StoredDataset[] = [],
): Promise<SavedWorkspaceSummary> => {
  assertDocFits(doc);
  const client = await authedClient();
  const { data, error } = await client
    .from(TABLE)
    .update({ doc, datasets })
    .eq("id", id)
    .select("id, name, updated_at")
    .maybeSingle<Row>();
  if (error) throw classify(error, "Couldn't save the Workspace");
  if (!data) throw new SavedWorkspaceError("not-found", `No Workspace ${id} for this Account.`);
  return toSummary(data);
};

export const loadSavedWorkspace = async (id: string): Promise<SavedWorkspace> => {
  const client = await authedClient();
  const { data, error } = await client
    .from(TABLE)
    .select("id, name, updated_at, doc, datasets")
    .eq("id", id)
    .maybeSingle<Row & { doc: WorkspaceDocV1; datasets: unknown }>();
  // A malformed id is a Postgres `22P02`: for the visitor that is a Workspace that isn't there.
  if (error?.code === "22P02") throw new SavedWorkspaceError("not-found", error.message);
  if (error) throw classify(error, "Couldn't open the Workspace");
  if (!data) throw new SavedWorkspaceError("not-found", `No Workspace ${id} for this Account.`);
  return { ...toSummary(data), doc: data.doc, datasets: parseStoredDatasets(data.datasets) };
};

/** One of a saved Workspace's imported files, read back with the Account's session. */
export const readSavedWorkspaceFile = async (path: string): Promise<string> =>
  readPrivateFileText(await authedClient(), path);

/** The Account's Workspaces, last saved first. */
export const listSavedWorkspaces = async (): Promise<SavedWorkspaceSummary[]> => {
  const client = await authedClient();
  const { data, error } = await client
    .from(TABLE)
    .select("id, name, updated_at")
    .order("updated_at", { ascending: false })
    .overrideTypes<Row[], { merge: false }>();
  if (error) throw classify(error, "Couldn't list Workspaces");
  return (data ?? []).map(toSummary);
};

export const renameSavedWorkspace = async (id: string, name: string): Promise<void> => {
  const client = await authedClient();
  const { data, error } = await client.from(TABLE).update({ name: normalizeName(name) }).eq("id", id).select("id");
  if (error) throw classify(error, "Couldn't rename the Workspace");
  if (!data?.length) throw new SavedWorkspaceError("not-found", `No Workspace ${id} for this Account.`);
};

export const deleteSavedWorkspace = async (id: string): Promise<void> => {
  const client = await authedClient();
  const { error } = await client.from(TABLE).delete().eq("id", id);
  if (error) throw classify(error, "Couldn't delete the Workspace");
};
