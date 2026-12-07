import { localNameFromUri } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { formatCompactCount, formatFileSize, humanizeEntityUri, humanizeTypeUri, localName, slugify } from "./formatting";

// Characterization tests for the canonical extractor's own default-fallback semantics,
// covering behavior that web's `localName` wrapper (always passes `uri` as fallback) doesn't exercise.
describe("localNameFromUri (core, direct)", () => {
  it("falls back to the literal 'term' when nothing is extractable and no fallback is given", () => {
    expect(localNameFromUri("")).toBe("term");
    expect(localNameFromUri("###")).toBe("term");
    expect(localNameFromUri(undefined)).toBe("term");
  });

  it("returns just the local part of a prefixed-name fallback (contains ':')", () => {
    expect(localNameFromUri("", "foo:bar")).toBe("bar");
    expect(localNameFromUri(undefined, "foo:bar")).toBe("bar");
  });

  it("returns a plain (non-prefixed) fallback as-is", () => {
    expect(localNameFromUri(undefined, "plainfallback")).toBe("plainfallback");
  });

  it("(uri, uri) reproduces the historical web/server fallback-to-original-uri behavior", () => {
    expect(localNameFromUri("", "")).toBe("");
    expect(localNameFromUri("###", "###")).toBe("###");
  });
});

describe("localName", () => {
  it("takes the segment after the final slash or hash", () => {
    expect(localName("https://example.org/SemantraOntology/item-deed")).toBe("item-deed");
    expect(localName("http://semantra.org/ontology/dnd#MoralAlignment")).toBe("MoralAlignment");
    expect(localName("https://ex.org/a/b/c/")).toBe("c");
  });

  // Captures the pre-consolidation behavior now that this delegates to core's localNameFromUri.
  it("ignores a trailing slash or hash", () => {
    expect(localName("http://example.org/foo/bar/")).toBe("bar");
    expect(localName("http://example.org/foo#bar/")).toBe("bar");
    expect(localName("http://example.org/foo/bar#")).toBe("bar");
  });

  it("falls back to the original uri string when nothing is extractable", () => {
    expect(localName("")).toBe("");
    expect(localName("###")).toBe("###");
  });

  it("returns a bare host when there is no path segment", () => {
    expect(localName("http://example.org/")).toBe("example.org");
    expect(localName("http://example.org")).toBe("example.org");
  });

  it("returns a string with no separators unchanged", () => {
    expect(localName("no-slashes-or-hash")).toBe("no-slashes-or-hash");
  });
});

describe("humanizeEntityUri", () => {
  it("strips the namespace and de-slugifies the local name", () => {
    expect(
      humanizeEntityUri("https://example.org/SemantraOntology/item-deed-to-abracadamuss-former-residence"),
    ).toBe("Item Deed To Abracadamuss Former Residence");
  });

  it("drops the leading type prefix when it matches the entity type", () => {
    expect(
      humanizeEntityUri(
        "https://example.org/SemantraOntology/item-deed-to-abracadamuss-former-residence",
        "https://example.org/SemantraOntology/Item",
      ),
    ).toBe("Deed To Abracadamuss Former Residence");
    expect(
      humanizeEntityUri(
        "https://example.org/SemantraOntology/moralalignment-lawful-evil",
        "http://semantra.org/ontology/dnd#MoralAlignment",
      ),
    ).toBe("Lawful Evil");
  });

  it("does not strip a prefix that is not the type", () => {
    expect(
      humanizeEntityUri("https://ex.org/young-green-dragon", "https://ex.org/Monster"),
    ).toBe("Young Green Dragon");
  });

  it("falls back to the local name when there is nothing to humanize", () => {
    expect(humanizeEntityUri("https://ex.org/123")).toBe("123");
  });
});

describe("humanizeTypeUri", () => {
  it("returns the CamelCase-preserving local name", () => {
    expect(humanizeTypeUri("http://semantra.org/ontology/dnd#MoralAlignment")).toBe("MoralAlignment");
    expect(humanizeTypeUri("http://schema.org/Place")).toBe("Place");
  });
});

describe("formatCompactCount", () => {
  it("returns numbers under 1000 unchanged", () => {
    expect(formatCompactCount(0)).toBe("0");
    expect(formatCompactCount(42)).toBe("42");
    expect(formatCompactCount(999)).toBe("999");
  });

  it("formats thousands with a 'k' suffix, dropping a trailing .0", () => {
    expect(formatCompactCount(1234)).toBe("1.2k");
    expect(formatCompactCount(1000)).toBe("1k");
    expect(formatCompactCount(12_345)).toBe("12.3k");
  });

  it("formats millions with an 'M' suffix", () => {
    expect(formatCompactCount(1_000_000)).toBe("1M");
    expect(formatCompactCount(2_500_000)).toBe("2.5M");
  });

  it("formats billions with a 'B' suffix", () => {
    expect(formatCompactCount(1_000_000_000)).toBe("1B");
  });

  it("preserves the sign for negative counts", () => {
    expect(formatCompactCount(-1234)).toBe("-1.2k");
    expect(formatCompactCount(-42)).toBe("-42");
  });
});

describe("slugify", () => {
  it("lowercases and dashes non-alphanumeric runs", () => {
    expect(slugify("Place of Birth")).toBe("place-of-birth");
    expect(slugify("Foo, Bar & Baz")).toBe("foo-bar-baz");
  });

  it("strips leading/trailing dashes and collapses punctuation runs", () => {
    expect(slugify("  --Hello!!  ")).toBe("hello");
    expect(slugify("a___b   c")).toBe("a-b-c");
  });

  it("returns an empty string when nothing is alphanumeric (caller supplies the fallback)", () => {
    expect(slugify("###")).toBe("");
    expect(slugify("   ")).toBe("");
    expect(slugify("") || "pack").toBe("pack");
  });
});

describe("formatFileSize", () => {
  it("says bytes under a kilobyte, whole kilobytes under a megabyte, and megabytes to one decimal", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1023)).toBe("1023 B");
    expect(formatFileSize(1024)).toBe("1 KB");
    expect(formatFileSize(1536)).toBe("2 KB");
    expect(formatFileSize(175_798)).toBe("172 KB");
    expect(formatFileSize(9_216_331)).toBe("8.8 MB");
  });

  it("counts a megabyte as the import limit's message does: 50 x 1024 x 1024 bytes is 50 MB", () => {
    expect(formatFileSize(50 * 1024 * 1024)).toBe("50.0 MB");
    expect(formatFileSize(1024 * 1024)).toBe("1.0 MB");
  });

  it("never says 1024 KB or 1024 MB: a size that rounds up to it is the next unit", () => {
    expect(formatFileSize(1024 * 1024 - 513)).toBe("1023 KB");
    expect(formatFileSize(1024 * 1024 - 512)).toBe("1.0 MB");
    expect(formatFileSize(1024 ** 3 - 1)).toBe("1.0 GB");
  });

  it("reads in gigabytes from a gigabyte up", () => {
    expect(formatFileSize(1024 ** 3)).toBe("1.0 GB");
    expect(formatFileSize(2.5 * 1024 ** 3)).toBe("2.5 GB");
  });

  it("gives no size at all for what is not one", () => {
    for (const notASize of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, undefined as unknown as number]) {
      expect(formatFileSize(notASize)).toBeNull();
    }
  });
});
