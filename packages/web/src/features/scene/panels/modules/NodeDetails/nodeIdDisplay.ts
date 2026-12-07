import { humanizeEntityUri } from "@/shared/lib/formatting";

const UUID_PREFIX_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Tags that are really source UUIDs are provenance noise, not user-facing tags. */
export const isDisplayableTag = (tag: string): boolean => !UUID_PREFIX_RE.test(tag);

/**
 * Human identity line for a node: prefer the stable external id (the part after
 * the sourceId prefix, e.g. "Q30"), never the raw internal UUID.
 */
export const displayNodeId = (nodeId: string): string | null => {
  if (!UUID_PREFIX_RE.test(nodeId)) return nodeId;
  const suffix = nodeId.replace(UUID_PREFIX_RE, "").replace(/^:/, "");
  return suffix.length > 0 ? suffix : null;
};

/** The node's display label: the stored `label` if non-empty, else a humanized
 * form of the fallback id (typed by `attributes.type` when present). */
export const getDisplayLabel = (
  attributes: Record<string, unknown>,
  fallback: string,
): string =>
  typeof attributes.label === "string" && attributes.label.trim()
    ? attributes.label
    : humanizeEntityUri(
        fallback,
        typeof attributes.type === "string" ? attributes.type : undefined,
      );

/** The node's type string, or undefined when absent/blank. */
export const getNodeType = (attributes: Record<string, unknown>): string | undefined =>
  typeof attributes.type === "string" && attributes.type.trim()
    ? attributes.type
    : undefined;
