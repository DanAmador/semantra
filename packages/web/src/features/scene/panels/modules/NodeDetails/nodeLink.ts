import { displayNodeId } from "./nodeIdDisplay";

/** A web address a person can open: http or https only, never `javascript:`, `data:` or `file:`. */
export const isWebAddress = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value.trim());
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

/** Fields that name the node's own page, in the order they are preferred. */
const PAGE_FIELDS = ["url", "html_url", "href", "link", "homepage", "website", "wikidataUrl"];
/** Fields whose address is a picture of the node, not its page. */
const PICTURE_FIELD = /avatar|image|icon|thumbnail|logo/i;

/**
 * Where the inspector opens a node in a new tab: its page field (`url` first), else the first other
 * property that is a web address and not a picture, else its own id when the id is one (Wikidata's
 * entities). `null` when it has none.
 */
export const nodeLink = (nodeId: string, attributes: Record<string, unknown>): string | null => {
  const properties =
    typeof attributes.properties === "object" && attributes.properties !== null
      ? (attributes.properties as Record<string, unknown>)
      : {};
  for (const field of PAGE_FIELDS) {
    if (isWebAddress(properties[field])) return properties[field].trim();
  }
  for (const [field, value] of Object.entries(properties)) {
    if (!PICTURE_FIELD.test(field) && isWebAddress(value)) return value.trim();
  }
  const id = displayNodeId(nodeId);
  return isWebAddress(id) ? id : null;
};
