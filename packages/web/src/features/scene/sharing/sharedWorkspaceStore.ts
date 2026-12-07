/**
 * Supabase-backed "Share this scene" links, immutable local-fork model: `shareWorkspace`
 * always INSERTs a new row under a fresh slug, never updates; opening `/shared/:slug`
 * hydrates an editable local copy whose own Share mints a new fork. Entirely env-gated:
 * `supabase` is `null` unless configured, and callers must hide the Share UI in that case.
 */
import type { WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import {
  parseStoredDatasets,
  readSharedFileText,
  type StoredDataset,
} from "@/features/saved-workspaces/datasetFileStorage";
import { serializeWorkspaceWithPhysics } from "@/features/scene/saved/scenePhysics";
import { isSupabaseConfigured, supabase } from "@/shared/api/supabaseClient";
import { errorMessage } from "@/shared/lib/errors";

const TABLE = "shared_workspaces";

/** 512 KB — mirrors the `pg_column_size(doc) < 524288` DB check so an oversized
 * doc is rejected client-side with a friendly message before the round-trip. */
const MAX_DOC_BYTES = 524288;

/** Length of the random slug in bytes → 24 hex chars. Unguessable (96 bits). */
const SLUG_BYTES = 12;

/** Thrown by `loadSharedWorkspace` when no row matches the slug. Callers can
 * branch on `err instanceof SharedWorkspaceNotFoundError` for a 404-style UI. */
export class SharedWorkspaceNotFoundError extends Error {
  constructor(slug: string) {
    super(`No shared scene found for "${slug}".`);
    this.name = "SharedWorkspaceNotFoundError";
  }
}

/**
 * A Share failure classified into one of four kinds so ShareDialog can show an honest,
 * actionable message; `message` preserves the diagnostic, `shareErrorMessage` maps `kind`
 * to user copy.
 */
export type ShareErrorKind = "not-configured" | "unavailable" | "too-large" | "unknown";

export class ShareError extends Error {
  readonly kind: ShareErrorKind;
  constructor(kind: ShareErrorKind, message: string) {
    super(message);
    this.name = "ShareError";
    this.kind = kind;
  }
}

/** The shape of a Supabase/PostgREST error both paths receive. */
interface SupabaseErrorLike {
  message?: string;
  code?: string;
}

/**
 * Is the sharing table missing (the migration was never applied)? PostgREST
 * reports it as a schema-cache miss or `undefined_table`. ONE predicate for the
 * share and open paths, so the same setup problem reads "isn't configured" in
 * both, not "isn't configured" on Share and a generic sentence on open.
 */
const isSharingTableMissing = (error: SupabaseErrorLike): boolean => {
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST205" ||
    code === "PGRST202" ||
    code === "42P01" ||
    /relation .* does not exist/i.test(message) ||
    /could not find the table/i.test(message) ||
    /schema cache/i.test(message)
  );
};

/** Classify a Supabase insert error. A missing table (migration not applied) presents
 * as a PostgREST schema-cache miss / undefined_table; everything else is unknown. */
export const classifyInsertError = (error: SupabaseErrorLike): ShareError => {
  const message = error.message ?? "unknown error";
  if (isSharingTableMissing(error)) {
    return new ShareError("not-configured", `Failed to share scene: ${message}`);
  }
  // supabase-js does NOT throw on a transport failure: it RESOLVES with an `error`
  // carrying the raw `TypeError: Failed to fetch`, so the try/catch around the insert
  // never sees it. A visitor was once shown "Failed to share scene: TypeError: Failed
  // to fetch". This is the `unavailable` case and has written copy.
  return new ShareError(
    isTransportFailure(message) ? "unavailable" : "unknown",
    `Failed to share scene: ${message}`
  );
};

/**
 * Does a Supabase error message describe a network or transport failure (offline,
 * DNS, CORS, a paused project) rather than a database answer? Shared by the share
 * and load paths so the two classify the same failure the same way.
 */
const isTransportFailure = (message: string): boolean =>
  /failed to fetch|networkerror|fetch failed|load failed|network request failed/i.test(message);

const SHARE_FALLBACK = "Couldn't share this scene. Try again in a moment.";

/**
 * Maps a Share failure to the sentence the visitor reads. NEVER returns raw error
 * text: server and engine wording ("rls denied", "TypeError: ...") belongs in the
 * console (the dialog logs the error with `console.debug`), not in front of someone
 * trying to share a link. `too-large` is our own composed sentence, sizes included.
 */
export const shareErrorMessage = (err: unknown): string => {
  if (err instanceof ShareError) {
    switch (err.kind) {
      case "not-configured":
        return "Sharing isn't configured in this build.";
      case "unavailable":
        return "Couldn't reach the sharing service, try again.";
      case "too-large":
        return err.message;
      case "unknown":
        return SHARE_FALLBACK;
    }
  }
  return SHARE_FALLBACK;
};

/**
 * Why opening a `/shared/:slug` link failed, by kind. `message` keeps the raw
 * diagnostic for `console.debug`; {@link sharedLoadErrorMessage} maps the kind to
 * the sentence the visitor reads.
 *
 * - `not-configured`: this build has no sharing backend, or the sharing table
 *   is missing (the migration was never applied).
 * - `unavailable`: the service could not be reached.
 * - `unreadable`: the row loaded, but its document fails this build's version
 *   and shape check. Tagged by the route around `parseWorkspaceDocV1` ONLY.
 * - `unknown`: anything else.
 *
 * A missing row is {@link SharedWorkspaceNotFoundError}, not a kind here: one
 * class, one sentence, nothing to drift.
 */
export type SharedLoadErrorKind = "not-configured" | "unavailable" | "unreadable" | "unknown";

export class SharedLoadError extends Error {
  readonly kind: SharedLoadErrorKind;
  constructor(kind: SharedLoadErrorKind, message: string) {
    super(message);
    this.name = "SharedLoadError";
    this.kind = kind;
  }
}

const LOAD_FALLBACK = "Couldn't open this shared scene. Try again in a moment.";

/**
 * Maps a failure to open a shared link to the sentence the visitor reads. Like
 * {@link shareErrorMessage}, NEVER returns raw error text; the route logs the
 * error itself with `console.debug`.
 */
export const sharedLoadErrorMessage = (err: unknown): string => {
  if (err instanceof SharedWorkspaceNotFoundError) {
    return "This shared scene couldn't be found. The link may be wrong or removed.";
  }
  if (!(err instanceof SharedLoadError)) return LOAD_FALLBACK;
  switch (err.kind) {
    case "not-configured":
      return "Sharing isn't configured on this deployment.";
    case "unavailable":
      return "Couldn't reach the sharing service. Check your connection and try again.";
    case "unreadable":
      return "This shared scene can't be opened in this version of Semantra.";
    case "unknown":
      return LOAD_FALLBACK;
  }
};

/** Unguessable, URL-safe slug. `crypto.getRandomValues` keeps it dependency-free
 * (the repo has no id util); 12 bytes → 24 hex chars, well past the 12-char floor. */
const generateSlug = (): string => {
  const bytes = new Uint8Array(SLUG_BYTES);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const docByteSize = (doc: WorkspaceDocV1): number =>
  new Blob([JSON.stringify(doc)]).size;

/**
 * Serializes the current workspace and inserts it as a new immutable share row (never
 * updates). `opts.forkedFrom` records the slug this scene was opened from for lineage;
 * `opts.datasets`, the imported Datasets whose files the caller stored in the public
 * bucket, so the link opens with them; `opts.name`, what the page it opens is titled.
 */
export const shareWorkspace = async (
  opts: { forkedFrom?: string; datasets?: readonly StoredDataset[]; name?: string } = {}
): Promise<{ slug: string }> => {
  const client = supabase;
  if (!isSupabaseConfigured() || !client) {
    throw new ShareError("not-configured", "Sharing isn't configured on this deployment.");
  }

  // With its physics mode, so the link opens in the layout it was shared in (Real places, say).
  const doc = serializeWorkspaceWithPhysics();

  const size = docByteSize(doc);
  if (size >= MAX_DOC_BYTES) {
    throw new ShareError(
      "too-large",
      `This scene is too large to share (${Math.round(size / 1024)} KB; limit ${Math.round(
        MAX_DOC_BYTES / 1024
      )} KB). Trim sources or queries and try again.`
    );
  }

  const slug = generateSlug();

  let error: { message?: string; code?: string } | null;
  try {
    ({ error } = await client.from(TABLE).insert({
      slug,
      doc,
      forked_from: opts.forkedFrom ?? null,
      ...(opts.datasets?.length ? { datasets: opts.datasets } : {}),
      ...(sharedName(opts.name) ? { name: sharedName(opts.name) } : {}),
    }));
  } catch (networkErr) {
    // A rejected insert is a transport failure (offline / 5xx / timeout) — the
    // API-level error path below returns `{ error }` instead of throwing.
    throw new ShareError(
      "unavailable",
      `Couldn't reach the sharing service: ${
        errorMessage(networkErr, String(networkErr))
      }`
    );
  }

  if (error) {
    throw classifyInsertError(error);
  }

  return { slug };
};

/** Read a shared doc back by slug. Throws `SharedWorkspaceNotFoundError` when
 * missing; the caller hydrates the returned doc via the canonical
 * hydrate → restore → resync sequence. */
export const loadSharedWorkspace = async (slug: string): Promise<WorkspaceDocV1> => {
  const client = supabase;
  if (!isSupabaseConfigured() || !client) {
    throw new SharedLoadError("not-configured", "Sharing isn't configured on this deployment.");
  }

  let result: { data: { doc: unknown } | null; error: SupabaseErrorLike | null };
  try {
    result = await client.from(TABLE).select("doc").eq("slug", slug).maybeSingle();
  } catch (networkErr) {
    // A rejected select is a transport failure, like the insert's.
    throw new SharedLoadError(
      "unavailable",
      `Failed to load shared scene: ${errorMessage(networkErr, String(networkErr))}`,
    );
  }
  const { data, error } = result;

  if (error) {
    const message = error.message ?? "unknown error";
    const kind: SharedLoadErrorKind = isSharingTableMissing(error)
      ? "not-configured"
      : isTransportFailure(message)
        ? "unavailable"
        : "unknown";
    throw new SharedLoadError(kind, `Failed to load shared scene: ${message}`);
  }
  if (!data) {
    throw new SharedWorkspaceNotFoundError(slug);
  }

  return data.doc as WorkspaceDocV1;
};

/** Longest share name, as the table's check says. */
export const MAX_SHARED_NAME_LENGTH = 120;

const sharedName = (name: string | undefined): string | undefined =>
  name?.trim().slice(0, MAX_SHARED_NAME_LENGTH) || undefined;

/** What a share keeps beside its doc: its imported Datasets' files and its name. */
export interface SharedExtras {
  datasets: StoredDataset[];
  name: string | null;
}

const NO_EXTRAS: SharedExtras = { datasets: [], name: null };

/**
 * A share's imported Datasets (`datasets` column) and name, or none. Never throws: a share made
 * before files and names travelled, or a column this deployment lacks, opens without them, and
 * restore says which Datasets are missing.
 */
export const loadSharedExtras = async (slug: string): Promise<SharedExtras> => {
  const client = supabase;
  if (!client) return NO_EXTRAS;
  try {
    const { data, error } = await client.from(TABLE).select("datasets, name").eq("slug", slug).maybeSingle();
    if (error) {
      console.debug("[shared-scene] no stored Datasets or name", error);
      return NO_EXTRAS;
    }
    const row = data as { datasets?: unknown; name?: unknown } | null;
    return {
      datasets: parseStoredDatasets(row?.datasets),
      name: typeof row?.name === "string" && row.name.trim() ? row.name : null,
    };
  } catch (error) {
    console.debug("[shared-scene] no stored Datasets or name", error);
    return NO_EXTRAS;
  }
};

/** One of a share's imported files, from the public bucket. */
export const readSharedDatasetFile = async (path: string): Promise<string> => {
  if (!supabase) throw new SharedLoadError("not-configured", "Sharing isn't configured on this deployment.");
  return readSharedFileText(supabase, path);
};
