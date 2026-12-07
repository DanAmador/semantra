import { isLiveGrouping } from "./groupingIds";

/** Explicit layer kind — see `NamedQuery.role` for the authoritative doc. */
export type Role = "structural" | "selection" | "group" | "system-projection";

/**
 * The role of a Query folder: a Query that bundles other Queries so they can be switched and
 * ordered together in the query list. The stored value "group" is legacy, kept so saved scenes load.
 */
export const QUERY_FOLDER_ROLE = "group" as const satisfies Role;

// Id prefixes for machinery queries; fallback classifier for queries predating explicit role/origin.
const SELECTION_ID_PREFIXES = [
  "selection:", // click-to-select / pinned selection layers
] as const;

const SYSTEM_PROJECTION_ID_PREFIXES = [
  "kind-hide:", // manual node-kind visibility toggles
  "view:", // structural "view as" projections
  "semantic-highlight:",
  "semantic-dim:",
] as const;

// Explicit `role` wins; otherwise id-prefix machinery maps legacy/untagged queries, defaulting
// to "structural". Deliberately no "hover" role, hover stays TanStack-only, never a NamedQuery.
export const queryRole = (query: { id: string; role?: Role }): Role => {
  if (query.role) return query.role;
  if (SELECTION_ID_PREFIXES.some((prefix) => query.id.startsWith(prefix))) return "selection";
  if (SYSTEM_PROJECTION_ID_PREFIXES.some((prefix) => query.id.startsWith(prefix))) return "system-projection";
  return "structural";
};

/** Is this query a Query folder? Read through here, never by comparing the legacy role string. */
export const isQueryFolder = (query: { id: string; role?: Role }): boolean =>
  queryRole(query) === QUERY_FOLDER_ROLE;

// Is this system machinery rather than a front-facing user query? The registry shows only user
// queries by default; classification reads `origin`, then `transient`, then `queryRole`'s fallback.
export const isSystemQuery = (query: { id: string; origin?: "user" | "system"; transient?: boolean; role?: Role }): boolean => {
  if (query.origin) return query.origin === "system";
  if (query.transient) return true;
  return queryRole(query) !== "structural";
};

/** A front-facing, user-authored query (the inverse of {@link isSystemQuery}). */
export const isUserQuery = (query: { id: string; origin?: "user" | "system"; transient?: boolean }): boolean => !isSystemQuery(query);

/** Returns true if a query is durable and should be persisted to workspaces. */
export const isSerializableQuery = (query: {
  id: string;
  origin?: "user" | "system";
  transient?: boolean;
  producer?: { kind?: string };
}): boolean => {
  if (query.transient) return false;
  // A `remote` producer is a durable descriptor that re-runs against the live connector on
  // restore; detected structurally, never by an id literal.
  const isConnectorQuery = query.producer?.kind === "remote";
  const isAllowedSystem =
    query.id.startsWith("attach:") ||
    query.id.startsWith("kind-hide:") ||
    query.id.startsWith("edge-hide:") ||
    query.id.startsWith("selection:") ||
    // Must be serialized so an imported workspace re-materializes its source graph on restore.
    query.id.startsWith("load-all:") ||
    // The Territories view entry (on/off + reach), a user decision that saves with the scene.
    query.id.startsWith("territories:") ||
    // The live Group by (scene-chrome R21, CR1): how the Scene is grouped saves with the Workspace.
    isLiveGrouping(query);
  if (isConnectorQuery || isAllowedSystem) return true;
  if (query.origin === "system") return false;
  return !isSystemQuery(query);
};
