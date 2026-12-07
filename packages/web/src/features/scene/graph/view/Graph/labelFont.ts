import geistSans500Url from "@fontsource/geist-sans/files/geist-sans-latin-500-normal.woff?url";

/**
 * The one font of the Scene's troika text (#223): node labels, their descriptions, edge labels,
 * the status markers and the semantic sinks' labels. Geist Sans 500, our own copy, served from
 * our origin under the deploy's base path. troika-three-text 0.52 reads .ttf, .otf and .woff,
 * not .woff2, hence the .woff.
 */
export const LABEL_FONT_URL: string = geistSans500Url;

/**
 * The code points the file gives a glyph, as troika reads its cmap (`labelFont.test.ts` checks
 * them against the installed file). Latin with most of Latin Extended-A, punctuation, arrows and
 * a few symbols; no Cyrillic, Greek, CJK or emoji.
 */
const LABEL_FONT_CODE_POINTS =
  "20-7e,a0-113,116-12b,12e-137,139-13e,141-148,14a-14d,150-17e,18f,192,1b7,1cd-1ce,1e4-1e9," +
  "1ee-1ef,218-21b,237,259,292,2b9,2bc,2c6-2c8,2d8-2dd,300-304,306-308,30a-30c,312,326-328,335," +
  "39b,3a9,3bb,3c0,e3f,1e20-1e21,1e80-1e85,1e9e,1ebc-1ebd,1ef2-1ef3,1ef8-1ef9,2013-2014," +
  "2018-201a,201c-201e,2020-2022,2026,2030,2032-2033,2039-203a,2044,2070,2074-2079,2080-2089," +
  "20aa,20ac,20b4,20b9,20bd,2107,2116-2117,2122,2153-2155,215b-215e,2190-2199,219d,21a9-21aa," +
  "21b0-21b1,21b3-21b5,21e4-21e5,21e7,2202,2206,220f,2211-2212,221a,221e,222b,2248,2260," +
  "2264-2265,23ce,240b-240c,2460-2468,24ea,24ff,25b2-25b3,25b6-25b7,25bc-25bd,25c0-25c1," +
  "25ca-25cc,25cf,2639-263a,2776-277e,3002-3003,3008-3011,3014-3017,301c,a78b-a78c,ff01-ff03," +
  "ff05-ff0a,ff0c-ff0f,ff1a-ff1b,ff1f-ff20,ff3b-ff3d,ff3f,ff5b,ff5d";

export const LABEL_FONT_RANGES: ReadonlyArray<readonly [number, number]> = LABEL_FONT_CODE_POINTS.split(
  ",",
).map((range) => {
  const [start = "", end = start] = range.split("-");
  return [parseInt(start, 16), parseInt(end, 16)] as const;
});

const inLabelFont = (codePoint: number): boolean => {
  let low = 0;
  let high = LABEL_FONT_RANGES.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [start, end] = LABEL_FONT_RANGES[middle] ?? [0, -1];
    if (codePoint < start) high = middle - 1;
    else if (codePoint > end) low = middle + 1;
    else return true;
  }
  return false;
};

/** What a character the label font lacks shows as. */
export const MISSING_GLYPH = "?";

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
const WHITESPACE = /\s/u;
const MARK_OR_FORMAT = /[\p{M}\p{Cf}]/u;

const allInLabelFont = (chars: string): boolean =>
  [...chars].every((char) => inLabelFont(char.codePointAt(0) ?? 0));

/**
 * The text to give troika: only characters the label font has. troika sends to jsDelivr for a
 * fallback font for any other one (and still does when told to look elsewhere and that fails).
 * A letter the font has no single glyph for, but every part of (Vietnamese ế, Pinyin ǐ), is drawn
 * as its letter and marks; any other character shows as `MISSING_GLYPH`, a mark or joiner that
 * only shaped it is dropped, and a space the font lacks becomes a plain one (a line break inside
 * the text stays: troika gives it the font of the character before it).
 */
export const labelText = (text: string): string => {
  if (PRINTABLE_ASCII.test(text)) return text;
  let shown = "";
  for (const char of text.normalize("NFC")) {
    if (inLabelFont(char.codePointAt(0) ?? 0)) {
      shown += char;
      continue;
    }
    const parts = char.normalize("NFD");
    if (parts !== char && allInLabelFont(parts)) shown += parts;
    else if (WHITESPACE.test(char)) shown += char === "\n" && shown.length > 0 ? "\n" : " ";
    // Cyrillic, Greek (bar Λ Ω λ π), CJK and emoji show as "?": this 2023 Geist (latin only) lacks them; no merged font is built (#223).
    else if (!MARK_OR_FORMAT.test(char)) shown += MISSING_GLYPH;
  }
  return shown;
};
