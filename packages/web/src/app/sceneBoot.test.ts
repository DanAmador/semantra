import { describe, expect, it } from "vitest";

import { bootsWithoutScene } from "./sceneBoot";

// #178: a boot onto a page with no Scene skips the Scene's boot work, and with it three.js.
describe("bootsWithoutScene", () => {
  it("knows Settings needs no Scene, on the root deploy and under the Pages base path", () => {
    expect(bootsWithoutScene("/settings", "/")).toBe(true);
    expect(bootsWithoutScene("/settings/", "/")).toBe(true);
    expect(bootsWithoutScene("/semantic-graph/settings", "/semantic-graph/")).toBe(true);
  });

  // #204: opened on its own, the Workspace overview has no Scene to read and says "Nothing is open".
  it("knows the Workspace overview needs no Scene either, until one is opened from it", () => {
    expect(bootsWithoutScene("/workspace", "/")).toBe(true);
    expect(bootsWithoutScene("/workspace/", "/")).toBe(true);
    expect(bootsWithoutScene("/semantic-graph/workspace", "/semantic-graph/")).toBe(true);
  });

  // #205: a Dataset's page, on any of its parts, is the same: nothing to read until a Scene is open.
  it("knows a Dataset's page needs no Scene either, on each of its parts", () => {
    for (const path of ["/workspace/datasets/engine", "/workspace/datasets/engine/files", "/workspace/datasets/a%3Ab/mapping"]) {
      expect(bootsWithoutScene(path, "/")).toBe(true);
    }
    expect(bootsWithoutScene("/semantic-graph/workspace/datasets/engine/files", "/semantic-graph/")).toBe(true);
    expect(bootsWithoutScene("/workspace/datasets", "/")).toBe(false);
  });

  // #201: the Connectors page and each Connector's page are public, and open with no Scene.
  it("knows the Connectors page and a Connector's page need no Scene", () => {
    for (const path of ["/connectors", "/connectors/", "/connectors/graphify", "/connectors/saved%3Aabc"]) {
      expect(bootsWithoutScene(path, "/")).toBe(true);
    }
    expect(bootsWithoutScene("/semantic-graph/connectors/wikidata", "/semantic-graph/")).toBe(true);
    expect(bootsWithoutScene("/connectors/graphify/more", "/")).toBe(false);
  });

  it("boots the Scene as before for every other path, unknown ones included", () => {
    for (const path of ["/", "/scene", "/shared/abc123", "/login", "/sources/abc", "/dashboard", "/nowhere"]) {
      expect(bootsWithoutScene(path, "/")).toBe(false);
    }
    expect(bootsWithoutScene("/semantic-graph/", "/semantic-graph/")).toBe(false);
    expect(bootsWithoutScene("/semantic-graph/scene", "/semantic-graph/")).toBe(false);
  });
});
