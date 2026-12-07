import { describe, expect, it } from "vitest";

import { writtenFile, writtenSize } from "./fileTextRunner";
import { utf8Length } from "./fileTextTasks";
import { jsonTextWriter, linesIn } from "./jsonText";

/** A made-up file: a café's menu, with a few words past ASCII so a byte is not a character. */
const menuFile = () => ({
  name: "menu.json",
  json: {
    café: "Chez Zoë 😀",
    items: [
      { name: "Crème brûlée", price: 7.5, tags: ["sweet", "French"] },
      { name: "Soup", price: 5, tags: [] },
    ],
    open: true,
  },
});

// #205: the whole file, written out again on a Worker (here, where there is none, in this thread).
describe("writtenSize and writtenFile", () => {
  it("measures the file written out again with two spaces to a step: its bytes as saved and its lines", async () => {
    const file = menuFile();
    const text = JSON.stringify(file.json, null, 2);
    const size = await writtenSize(file);
    expect(size).toEqual({ bytes: new TextEncoder().encode(text).length, lines: linesIn(text) });
    // UTF-8, as the file is saved: "é", "ë" and "û" take two bytes each, the face four.
    expect(size.bytes).toBeGreaterThan(text.length);
  });

  it("writes the file to save as the viewer shows it, a JSON file", async () => {
    const file = menuFile();
    const writer = jsonTextWriter(file.json);
    let shown = "";
    while (!writer.done) shown += writer.next(16);
    const blob = await writtenFile(file);
    expect(await blob.text()).toBe(shown);
    expect(blob.type).toBe("application/json");
    expect(blob.size).toBe((await writtenSize(file)).bytes);
  });

  it("measures a file once, however often its viewer asks, and writes it anew for each save", () => {
    const file = menuFile();
    expect(writtenSize(file)).toBe(writtenSize(file));
    expect(writtenSize(menuFile())).not.toBe(writtenSize(file));
    expect(writtenFile(file)).not.toBe(writtenFile(file));
  });

  it("counts UTF-8 bytes as the encoder does, a lone surrogate included", () => {
    for (const text of ["", "plain", "é", "😀", "a😀b", "\ud800", "\udc00x", "中文"]) {
      expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
    }
  });
});
