import type { NamedQuery } from "./namedQuery";
import { isSystemQuery, queryRole } from "./queryOrigin";

/**
 * A query the user made: not machinery (`origin: "system"`, transient rows), and not a selection
 * or projection layer, which carry `origin: "user"` too (`selection:current`), so `queryRole` is
 * read as well as the origin. A hide the user made (`H`, the legend's eye) is a line: it is how
 * they get it back.
 */
export const isConsoleLine = (query: NamedQuery): boolean => {
  if (isSystemQuery(query)) return false;
  if (query.origin === "user" && query.action === "hide") return true;
  return queryRole(query) === "structural";
};
