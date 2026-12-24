import { describe, expect, it } from "vitest";

import { edgeLabelRenderOrder } from "./EdgeLabel";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

describe("where a link's name draws", () => {
  it("is under the node names in Obsidian and on top elsewhere", () => {
    const undo = setHost({ ...browserHost, preferredLayout: "thin" });
    expect(edgeLabelRenderOrder()).toBe(0);
    undo();
    expect(edgeLabelRenderOrder()).toBe(100);
  });
});
