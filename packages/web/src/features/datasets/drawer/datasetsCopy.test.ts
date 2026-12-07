import { describe, expect, it } from "vitest";

import { DATASETS_COPY, fillMessage, fillPlural } from "./datasetsCopy";

import { LIBRARY_COPY } from "@/features/datasets/library/libraryCopy";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";

describe("fillMessage", () => {
  it("fills a message's named slots, wherever they sit", () => {
    expect(fillMessage("Show {name}", { name: "Engine" })).toBe("Show Engine");
    expect(fillMessage("{count} in the Scene", { count: 3 })).toBe("3 in the Scene");
  });

  it("leaves a slot it has no value for as it is", () => {
    expect(fillMessage("{name}, live", {})).toBe("{name}, live");
  });
});

describe("fillPlural", () => {
  it("picks the whole message for the count's plural form, then fills it", () => {
    expect(fillPlural(DATASETS_COPY.rowMeta, 1, { type: "Live" })).toBe("Live · 1 node");
    expect(fillPlural(DATASETS_COPY.rowMeta, 0, { type: "Live" })).toBe("Live · 0 nodes");
    expect(fillPlural(DATASETS_COPY.rowMeta, 1234, { type: "Imported" })).toBe("Imported · 1,234 nodes");
  });

  it("reads an imported row's files and nodes as whole messages, one per count, after what read it", () => {
    const meta = (files: number, nodes: number) =>
      fillPlural(DATASETS_COPY.importedRowMeta, nodes, {
        read: fillMessage(DATASETS_COPY.readWithRow, { name: "Graphify" }),
        files: fillPlural(DATASETS_COPY.fileCount, files),
      });
    expect(meta(2, 71)).toBe("Read with Graphify · 2 files · 71 nodes");
    expect(meta(1, 1)).toBe("Read with Graphify · 1 file · 1 node");
  });
});

describe("DATASETS_COPY", () => {
  it("has no em dashes", () => {
    const strings = Object.values(DATASETS_COPY).flatMap((message) =>
      typeof message === "string" ? [message] : Object.values(message),
    );
    for (const text of strings) expect(text).not.toContain("—");
  });
});

describe("the foot's copy, on a desktop and on a phone (094)", () => {
  const desktop = [
    LIBRARY_COPY.dropHere.one,
    LIBRARY_COPY.dropHere.other,
    WORKSPACE_COPY.addData.hint,
  ];
  const phone = [
    LIBRARY_COPY.dropHerePhone.one,
    LIBRARY_COPY.dropHerePhone.other,
    WORKSPACE_COPY.addData.hintPhone,
  ];

  it("keeps the desktop words, which name the drop", () => {
    for (const text of desktop) expect(text).toMatch(/Drop/);
  });

  it("tells a phone to pick a file with the Import button, and never to drop or drag", () => {
    for (const text of phone) expect(text).not.toMatch(/drop|drag/i);
  });

  it("has no em dash and never says canvas, in either", () => {
    for (const text of [...desktop, ...phone]) {
      expect(text).not.toContain("—");
      expect(text).not.toMatch(/canvas/i);
    }
  });
});
