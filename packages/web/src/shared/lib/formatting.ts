import { localNameFromUri } from "@semantra/core";

/** Collapse internal whitespace runs to single spaces and trim the ends. */
export const normalizeWhitespace = (text: string): string =>
  text.trim().replace(/\s+/g, " ");

/** Whitespace-normalize and lowercase for case-insensitive comparison/indexing; do NOT use for display text. */
export const normalizeForCompare = (text: string): string =>
  text.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Lowercase, dash-separated slug. Returns "" for input with no alphanumerics,
 * callers supply their own fallback (e.g. `slugify(x) || "pack"`).
 */
export const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Last path segment of a URI (after the final `/` or `#`); falls back to the original `uri` rather than core's default `"term"`. */
export const localName = (uri: string): string => localNameFromUri(uri, uri);

const titleCase = (value: string): string =>
  value.replace(/\b\w/g, (char) => char.toUpperCase());

/**
 * Turn an entity URI (e.g. `.../item-deed-to-x`, type "Item") into readable text ("Deed To X"),
 * stripping the namespace and a leading `<type>-` prefix. Fallback only, use a real label when present.
 */
export const humanizeEntityUri = (uri: string, type?: string): string => {
  let name = localName(uri);

  if (type) {
    const typeToken = localName(type).toLowerCase().replace(/[^a-z0-9]/g, "");
    const prefix = name.toLowerCase().match(/^([a-z0-9]+)-/);
    if (prefix && prefix[1] === typeToken) {
      name = name.slice(prefix[1].length + 1);
    }
  }

  const words = name.replace(/[-_]+/g, " ").trim();
  return words ? titleCase(words) : localName(uri);
};

/** Readable form of a type/class URI: just its (CamelCase-preserving) local name. */
export const humanizeTypeUri = (uri: string): string => localName(uri);

/** Compact magnitude-suffixed count ("1.2k", "1M") for tight chip/badge UI; one decimal, trimmed when whole ("1.0k" -> "1k"). */
export const formatCompactCount = (n: number): string => {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs < 1000) return `${n}`;

  const units: [number, string][] = [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "k"],
  ];
  for (const [threshold, suffix] of units) {
    if (abs >= threshold) {
      const scaled = abs / threshold;
      const rounded = Math.round(scaled * 10) / 10;
      const text = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
      return `${sign}${text}${suffix}`;
    }
  }
  return `${n}`;
};

/**
 * A file's size in the words a person reads: "512 B", "172 KB", "8.8 MB", "1.0 GB". Whole
 * kilobytes, megabytes and gigabytes to one decimal. A kilobyte is 1,024 bytes here, the base the
 * import limit's own message uses ("larger than 50 MB" is 50 x 1024 x 1024), so a size on a chip
 * and the limit mean the same megabyte. `null` for what is no size (not a finite number, or a
 * negative one): whoever shows it then shows no size at all.
 */
export const formatFileSize = (bytes: number): string | null => {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (Math.round(bytes) < 1024) return `${Math.round(bytes)} B`;
  const kilobytes = Math.round(bytes / 1024);
  if (kilobytes < 1024) return `${kilobytes} KB`;
  const megabytes = (bytes / 1024 ** 2).toFixed(1);
  if (Number(megabytes) < 1024) return `${megabytes} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
};
