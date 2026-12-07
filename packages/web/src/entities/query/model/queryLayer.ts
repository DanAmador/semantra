import type { NamedQuery } from "./namedQuery";

/**
 * Layers: what the user picked out of the Scene to look at, drawn over it, as opposed to the
 * content queries that bring or arrange the whole graph (a load, an expand, a Grouping):
 * - the selection (`selection:current`, and a selection layer made from it);
 * - a path, made from the selection (the pipeline `path` Source) or fetched from a source (a
 *   remote `path` operation).
 *
 * Labels belong to layers: a layer names the few nodes it picked out, while labelling a content
 * query names every node it holds, which on a loaded Dataset or a Grouping is all of them.
 */

/** A path: its route is what it shows. */
export const isPathQuery = (query: Pick<NamedQuery, "producer">): boolean =>
  (query.producer.kind === "pipeline" && query.producer.source.kind === "path") ||
  (query.producer.kind === "remote" && query.producer.plan.operation.kind === "path");

/** The selection, or a selection layer made from it: labelled by its own `label` action. */
export const isSelectionLayer = (query: Pick<NamedQuery, "id">): boolean => query.id.startsWith("selection:");

/** A layer: the selection or a path. */
export const isLayerQuery = (query: Pick<NamedQuery, "id" | "producer">): boolean =>
  isSelectionLayer(query) || isPathQuery(query);
