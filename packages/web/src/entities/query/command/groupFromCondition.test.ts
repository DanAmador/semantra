// @vitest-environment jsdom
// "+ Group from a condition": a condition becomes one console query line with no appearance
// action (it changes nothing the Scene shows), named by the person, and one undo step removes it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { __resetQueryHistoryForTest, undo, redo } = await import("@/features/interaction/state/queryHistoryStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { runQueryCommand } = await import("./runQueryCommand");
const { isConsoleLine } = await import("@/entities/query/model/consoleLine");

import { byKind } from "@/entities/query/model/derivedQuery";

const queries = () => useNamedQueryStore.getState().queries;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
});

afterEach(() => __resetQueryHistoryForTest());

describe("addLine", () => {
  it("adds one user pipeline line with no action, labelled and handled by the name", async () => {
    await runQueryCommand({
      family: "traversal",
      kind: "addLine",
      source: byKind("code"),
      label: "Code files",
      handle: "Code files",
    });
    expect(queries()).toHaveLength(1);
    const [line] = queries();
    expect(line).toMatchObject({
      origin: "user",
      label: "Code files",
      handle: "codefiles",
      producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
    });
    expect("action" in line!).toBe(false);
    expect(isConsoleLine(line!)).toBe(true);
  });

  it("makes the handle a valid @handle from a punctuated name, and keeps the label as typed", async () => {
    await runQueryCommand({
      family: "traversal",
      kind: "addLine",
      source: byKind("code"),
      label: "Code (src)",
      handle: "Code (src)",
    });
    const [line] = queries();
    expect(line!.label).toBe("Code (src)");
    expect(line!.handle).toBe("codesrc");
    expect(line!.handle).toMatch(/^[a-z0-9_]+$/);
  });

  it("keeps the handle unique among the lines", async () => {
    const add = () =>
      runQueryCommand({
        family: "traversal",
        kind: "addLine",
        source: byKind("code"),
        label: "Code",
        handle: "Code",
      });
    await add();
    await add();
    expect(queries().map((query) => query.handle)).toEqual(["code", "code2"]);
  });

  it("is one undo step, and redo brings the line back", async () => {
    await settle();
    await runQueryCommand({ family: "traversal", kind: "addLine", source: byKind("code"), label: "Code" });
    await settle();
    expect(queries()).toHaveLength(1);
    await undo();
    expect(queries()).toHaveLength(0);
    await redo();
    expect(queries()).toHaveLength(1);
  });
});
