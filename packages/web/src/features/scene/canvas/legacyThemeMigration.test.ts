import { describe, expect, it } from "vitest";

import { migrateLegacyTypeColors } from "./legacyThemeMigration";
import { SCENE_DEFAULT_NODE_COLOR, SCENE_NODE_TYPE_PALETTE } from "./sceneTheme";

describe("migrateLegacyTypeColors", () => {
  it("moves each old ember-theme kind colour to the paper colour at the same index", () => {
    const migrated = migrateLegacyTypeColors({
      human: "#2ABFD4",
      city: "#39c3ae",
      book: "#D1AD41",
    });
    expect(migrated).toEqual({
      human: SCENE_NODE_TYPE_PALETTE[0],
      city: SCENE_NODE_TYPE_PALETTE[6],
      book: SCENE_NODE_TYPE_PALETTE[7],
    });
  });

  it("moves the old untyped colour to the new one", () => {
    expect(migrateLegacyTypeColors({ thing: "#A79D91" })).toEqual({ thing: SCENE_DEFAULT_NODE_COLOR });
  });

  it("keeps a colour the viewer picked themselves", () => {
    expect(migrateLegacyTypeColors({ person: "#123456" })).toEqual({ person: "#123456" });
  });

  it("returns the same object when nothing needed moving", () => {
    const colors = { person: SCENE_NODE_TYPE_PALETTE[2] };
    expect(migrateLegacyTypeColors(colors)).toBe(colors);
  });
});
