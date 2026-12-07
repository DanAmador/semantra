// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, readSettings } from "../src/host/settings";

describe("readSettings", () => {
  it("starts from the defaults and keeps only well-formed saved values", () => {
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ followActiveNote: true, openOnStartup: false, localViewDepth: 1, similar: "ask", upKeys: ["up"], relatedKeys: ["related"] });
    expect(readSettings({ followActiveNote: false, openOnStartup: "yes", localViewDepth: 2, unknown: 1 })).toEqual({
      followActiveNote: false,
      openOnStartup: false,
      localViewDepth: 2,
      similar: "ask",
      upKeys: ["up"],
      relatedKeys: ["related"],
    });
    expect(readSettings({ localViewDepth: 5 })).toMatchObject({ localViewDepth: 1 });
  });

  it("keeps the answer about Similar (ticket 037) and falls back to asking for anything else", () => {
    expect(readSettings({ similar: "on" }).similar).toBe("on");
    expect(readSettings({ similar: "off" }).similar).toBe("off");
    for (const bad of ["yes", true, 1, null, undefined]) expect(readSettings({ similar: bad }).similar).toBe("ask");
  });
});

describe("readSettings link keys", () => {
  it("reads comma lists and arrays, and falls back when empty", () => {
    expect(readSettings({ upKeys: "Parent, up", relatedKeys: ["see", " also "] })).toMatchObject({ upKeys: ["Parent", "up"], relatedKeys: ["see", "also"] });
    expect(readSettings({ upKeys: " , ", relatedKeys: 3 })).toMatchObject({ upKeys: ["up"], relatedKeys: ["related"] });
  });
});
