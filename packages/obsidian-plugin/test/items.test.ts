// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { hasItems, itemsOf } from "../src/host/items";

describe("itemsOf", () => {
  it("names notes and folders, and leaves out the vault root and files that are not notes", () => {
    const items = itemsOf([
      { path: "a.md", extension: "md" },
      { path: "pic.png", extension: "png" },
      { path: "folder", children: [] },
      { path: "/", children: [] },
    ]);
    expect(items).toEqual({ notes: ["a.md"], folders: ["folder"] });
    expect(hasItems(items)).toBe(true);
    expect(hasItems(itemsOf([{ path: "pic.png", extension: "png" }]))).toBe(false);
  });
});
