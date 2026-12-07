import { describe, expect, it } from "vitest";

import {
  applySetOp,
  resolveSelectionMode,
  setToggle,
  setWith,
  setWithout,
} from "@/shared/lib/setOperations";

describe("setOperations", () => {
  it("setWith adds once and preserves existing reference for no-op", () => {
    const base = new Set(["a"]);
    expect(setWith(base, "b")).toEqual(new Set(["a", "b"]));
    expect(setWith(base, "a")).toBe(base);
  });

  it("setWithout removes once and preserves existing reference for no-op", () => {
    const base = new Set(["a"]);
    expect(setWithout(base, "a")).toEqual(new Set<string>());
    expect(setWithout(base, "b")).toBe(base);
  });

  it("setToggle flips membership", () => {
    expect(setToggle(new Set(["a"]), "a")).toEqual(new Set<string>());
    expect(setToggle(new Set(["a"]), "b")).toEqual(new Set(["a", "b"]));
  });

  it("applySetOp handles replace add and remove", () => {
    const base = new Set(["a"]);

    expect(applySetOp(base, ["b"], "replace")).toEqual(new Set(["b"]));
    expect(applySetOp(base, ["b"], "add")).toEqual(new Set(["a", "b"]));
    expect(applySetOp(new Set(["a", "b"]), ["a"], "remove")).toEqual(
      new Set(["b"])
    );
  });

  it("resolveSelectionMode keeps legacy boolean behavior", () => {
    expect(resolveSelectionMode(true, "replace")).toBe("add");
    expect(resolveSelectionMode(false, "add")).toBe("replace");
    expect(resolveSelectionMode(undefined, "remove")).toBe("remove");
  });
});
