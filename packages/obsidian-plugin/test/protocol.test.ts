// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { AUTH_RETURN_CODE } from "../../web/src/shared/host/hostPort";
import { handleSemantraUri, noteFromUri } from "../src/host/protocol";

const setUp = (notes: string[] = ["Ideas/a.md", "b.md"]) => {
  const emitAuthReturn = vi.fn();
  const showNote = vi.fn();
  const handle = (params: Record<string, string>) => handleSemantraUri(params, { emitAuthReturn, showNote, isNote: (path) => notes.includes(path) });
  return { handle, emitAuthReturn, showNote };
};

describe("the obsidian://semantra address (ticket 012)", () => {
  it("hands a sign-in code to the app, and nothing else on do=auth", () => {
    const { handle, emitAuthReturn, showNote } = setUp();
    handle({ do: "auth", code: "0f8fad5b-d9cb-469f-a165-70867728950e", file: "b.md" });
    expect(emitAuthReturn).toHaveBeenCalledWith("0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(showNote).not.toHaveBeenCalled();
  });

  it("ignores an auth address with no code, an empty one, or an absurdly long one", () => {
    const { handle, emitAuthReturn } = setUp();
    handle({ do: "auth" });
    handle({ do: "auth", code: "" });
    handle({ do: "auth", code: "x".repeat(1000) });
    expect(emitAuthReturn).not.toHaveBeenCalled();
  });

  it("hands over only a code the app's one rule accepts (AUTH_RETURN_CODE)", () => {
    const { handle, emitAuthReturn } = setUp();
    const codes = ["0f8fad5b-d9cb-469f-a165-70867728950e", "short", "a".repeat(129), "0f8fad5b-d9cb&do=show&file=x", "0f8fad5b d9cb 469f a165", "x".repeat(16)];
    for (const code of codes) handle({ do: "auth", code });
    expect(emitAuthReturn.mock.calls.map(([code]) => code)).toEqual(codes.filter((code) => AUTH_RETURN_CODE.test(code)));
    expect(emitAuthReturn.mock.calls).toEqual([["0f8fad5b-d9cb-469f-a165-70867728950e"], ["x".repeat(16)]]);
  });

  it("shows a note of the vault, with or without .md", () => {
    const { handle, showNote } = setUp();
    handle({ do: "show", file: "Ideas/a" });
    handle({ do: "show", file: "b.md" });
    handle({ do: "show", file: "B.MD" });
    // F6: the vault is case-sensitive, so an upper-case extension is read as the note's own `.md`.
    handle({ do: "show", file: "Ideas/a.MD" });
    expect(showNote.mock.calls).toEqual([["Ideas/a.md"], ["b.md"], ["Ideas/a.md"]]);
  });

  it("never shows a path outside the vault, or a note the vault does not have", () => {
    const { handle, showNote } = setUp(["b.md", "../b.md", "/etc/b.md", "c.md"]);
    for (const file of ["../b", "/etc/b", "Ideas/../../b", "C:\\x", "a\\b", "x\0y", "", "..", "nope"]) handle({ do: "show", file });
    expect(showNote).not.toHaveBeenCalled();
  });

  it("ignores an unknown action", () => {
    const { handle, emitAuthReturn, showNote } = setUp();
    handle({ do: "delete", code: "0f8fad5b-d9cb-469f-a165-70867728950e", file: "b" });
    handle({ code: "0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(emitAuthReturn).not.toHaveBeenCalled();
    expect(showNote).not.toHaveBeenCalled();
  });

  it("noteFromUri normalises one name and refuses the rest", () => {
    expect(noteFromUri("a/b")).toBe("a/b.md");
    expect(noteFromUri("a/b.md")).toBe("a/b.md");
    expect(noteFromUri("a/b.MD")).toBe("a/b.md");
    expect(noteFromUri("a//b")).toBeNull();
    expect(noteFromUri("./a")).toBeNull();
    expect(noteFromUri(" a")).toBeNull();
  });
});
