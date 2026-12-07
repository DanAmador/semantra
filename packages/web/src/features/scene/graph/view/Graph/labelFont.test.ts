import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { LABEL_FONT_RANGES, LABEL_FONT_URL, MISSING_GLYPH, labelText } from "./labelFont";

/**
 * The Scene's text is drawn by troika in Geist Sans 500, our own copy, and nothing it draws sends
 * for a font anywhere else (#223). troika fetches a fallback font from jsDelivr for any character
 * the given font lacks, and a fallback location of our own that fails sends it to jsDelivr anyway,
 * so the text it is given holds only characters the file has.
 */

const SRC = fileURLToPath(new URL("../../../../../", import.meta.url));
const require = createRequire(import.meta.url);

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
const fromSrc = (path: string): string => relative(SRC, path).split(sep).join("/");

/** What troika itself reads of a font file: the code points its cmap gives a glyph, as ranges. */
const codePointRangesOf = async (fontPath: string): Promise<Array<[number, number]>> => {
  const troika = dirname(
    createRequire(require.resolve("@react-three/drei")).resolve("troika-three-text/package.json"),
  );
  const load = async (lib: string) =>
    ((await import(pathToFileURL(join(troika, "libs", lib)).href)) as { default: () => unknown }).default();
  // Typr points `window` at `self` where there is no window; give it one for the parse.
  vi.stubGlobal("window", { TextDecoder });
  vi.spyOn(console, "debug").mockImplementation(() => {});
  const Typr = (await load("typr.factory.js")) as {
    parse: (buffer: ArrayBuffer) => unknown[];
    U: { codeToGlyph: (font: unknown, codePoint: number) => number };
  };
  const woff2otf = (await load("woff2otf.factory.js")) as (buffer: ArrayBuffer) => ArrayBuffer;
  const bytes = readFileSync(fontPath);
  const font = Typr.parse(woff2otf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)))[0];
  const ranges: Array<[number, number]> = [];
  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
    if (Typr.U.codeToGlyph(font, codePoint) <= 0) continue;
    const last = ranges[ranges.length - 1];
    if (last && last[1] === codePoint - 1) last[1] = codePoint;
    else ranges.push([codePoint, codePoint]);
  }
  return ranges;
};

/** True when troika finds the character at `index` of `text` in the label font, as it decides it. */
const troikaFindsInFont = (text: string, index: number): boolean => {
  const codePoint = text.codePointAt(index) ?? 0;
  // troika gives a whitespace after the first character the font of the one before it.
  if (index > 0 && /\s/.test(text[index] ?? "")) return true;
  return LABEL_FONT_RANGES.some(([start, end]) => start <= codePoint && codePoint <= end);
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the label font", () => {
  it("is our own copy of Geist Sans 500, a .woff troika reads, never a URL on another host", () => {
    expect(LABEL_FONT_URL).not.toMatch(/^([a-z][a-z0-9+.-]*:)?\/\//i);
    expect(LABEL_FONT_URL).toMatch(/geist-sans-latin-500-normal\.woff$/);
  });

  it("knows exactly the characters the installed file has, as troika reads them", async () => {
    const file = require.resolve("@fontsource/geist-sans/files/geist-sans-latin-500-normal.woff");
    expect(await codePointRangesOf(file)).toEqual(LABEL_FONT_RANGES);
  });

  it("is what every troika text in the app draws with, given only characters it has", () => {
    const texts = sourceFiles(SRC)
      .filter((path) => /from "@react-three\/drei"/.test(readFileSync(path, "utf8")))
      .flatMap((path) => {
        const source = readFileSync(path, "utf8");
        return [...source.matchAll(/<Text\b[\s\S]*?<\/Text>/g)].map((match) => ({
          file: fromSrc(path),
          usesFont: match[0].includes("font={LABEL_FONT_URL}"),
          keepsToFont: match[0].includes("labelText("),
        }));
      });

    expect(texts.length).toBeGreaterThanOrEqual(5);
    expect(texts.filter((text) => !text.usesFont || !text.keepsToFont)).toEqual([]);
  });

  it("is never fetched from Google's font servers anywhere in the app's source", () => {
    const offenders = sourceFiles(SRC)
      .filter((path) => !path.endsWith("labelFont.ts"))
      .filter((path) => /fonts\.(gstatic|googleapis)\.com/.test(readFileSync(path, "utf8")))
      .map(fromSrc);
    expect(offenders).toEqual([]);
  });
});

describe("labelText", () => {
  it("leaves a name in Latin letters as it is, accents and all", () => {
    for (const name of ["BibleEpubImportService", "Antonín Dvořák", "Kurt Gödel", "Łódź", "Ærø", "São Paulo", "Zürich · İstanbul"]) {
      expect(labelText(name)).toBe(name);
    }
  });

  it("composes an accent written as a separate mark into the letter the font has", () => {
    expect(labelText("Go\u{308}del")).toBe("Gödel");
  });

  it("draws a Vietnamese or Pinyin letter Geist has no single glyph for as its letter and marks", () => {
    expect(labelText("Huế")).toBe("Hue\u{302}\u{301}");
    expect(labelText("Nguyễn Du")).toBe("Nguye\u{302}\u{303}n Du");
    expect(labelText("Lǐ Bái")).toBe("Li\u{30C} Bái");
    expect(labelText("Thành phố Hồ Chí Minh")).toBe("Thành pho\u{302}\u{301} Ho\u{302}\u{300} Chí Minh");
    // Each still reads as the name it is once composed again.
    for (const name of ["Huế", "Nguyễn Du", "Lǐ Bái", "Thành phố Hồ Chí Minh"]) {
      expect(labelText(name).normalize("NFC")).toBe(name);
    }
  });

  it("still shows a letter as a question mark when Geist lacks one of its marks too", () => {
    // ộ needs the dot below (U+0323), which this Geist does not have.
    expect(labelText("Hà Nội")).toBe("Hà N?i");
  });

  it("shows each character of a script Geist lacks as a question mark", () => {
    expect(MISSING_GLYPH).toBe("?");
    expect(labelText("Москва")).toBe("??????");
    expect(labelText("東京 Tokyo")).toBe("?? Tokyo");
    expect(labelText("Αθήνα")).toBe("?????");
    expect(labelText("\u{1F600}")).toBe("?");
  });

  it("drops the joiners and variation selectors that only shape a character it replaced", () => {
    expect(labelText("❤\u{FE0F}")).toBe("?");
    expect(labelText("\u{1F469}\u{200D}\u{1F4BB}")).toBe("??");
  });

  it("keeps a line break inside a label and turns other spaces the font lacks into plain spaces", () => {
    expect(labelText("first\nsecond")).toBe("first\nsecond");
    expect(labelText("\nlead")).toBe(" lead");
    expect(labelText("a\tb\u{3000}c")).toBe("a b c");
  });

  it("gives troika nothing it would send for a fallback font", () => {
    const shown = labelText(
      "Москва 東京 \u{1F600} Ærø\u{A0}Dvořák\n\tŁódź क\u{93F} א ❤\u{FE0F} \u{1F469}\u{200D}\u{1F4BB} Huế Nguyễn Lǐ Hà Nội ǚ ẵ",
    );
    for (let index = 0; index < shown.length; index++) {
      expect(troikaFindsInFont(shown, index), `${JSON.stringify(shown[index])} at ${index}`).toBe(true);
    }
  });
});
