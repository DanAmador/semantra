import { beforeEach, describe, expect, it } from "vitest";

import { selectActionBinding, selectActionBindings } from "./actionBindingSelectors";

import {
  clearQueryActions,
  removeQueryAction,
  setQueryAction,
  setQueryActionEnabled,
  upsertQueryAction,
} from "@/entities/query/command/actionBindingCommands";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";


const queries = () => useNamedQueryStore.getState().queries;
const bindings = () => selectActionBindings(queries());

const seedQuery = (query: Partial<NamedQuery> & Pick<NamedQuery, "id">) => {
  useNamedQueryStore.getState().upsert({
    handle: query.id.replace(/[^a-zA-Z0-9]/g, "") || "query",
    producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    ...query,
  });
};

describe("action binding selectors and commands", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
  });

  it("derives action bindings from NamedQuery action fields", () => {
    seedQuery({ id: "q1", action: "label", enabled: true, origin: "user" });
    seedQuery({ id: "q2" });

    expect(bindings()).toEqual([
      expect.objectContaining({
        queryId: "q1",
        action: "label",
        enabled: true,
        origin: "user",
      }),
    ]);
    expect(selectActionBinding(queries(), "q1")?.action).toBe("label");
  });

  it("upserts action fields onto existing queries", () => {
    seedQuery({ id: "q1" });

    upsertQueryAction({
      queryId: "q1",
      action: "highlight",
      enabled: true,
      origin: "user",
      params: { color: "#fff" },
    });

    expect(useNamedQueryStore.getState().queries[0]).toMatchObject({
      id: "q1",
      action: "highlight",
      enabled: true,
      origin: "user",
      params: { color: "#fff" },
    });
  });

  it("creates an autogen placeholder for unknown query ids", () => {
    upsertQueryAction({
      queryId: "missing:one",
      action: "dim",
      enabled: true,
      origin: "system",
    });

    expect(useNamedQueryStore.getState().queries[0]).toMatchObject({
      id: "missing:one",
      handle: "autogen_missingone",
      action: "dim",
      origin: "system",
    });
  });

  it("set/remove/clear mutate only action fields", () => {
    seedQuery({ id: "q1", action: "label", enabled: true, origin: "user" });

    setQueryAction("q1", "hide");
    setQueryActionEnabled("q1", false);
    expect(selectActionBinding(queries(), "q1")).toMatchObject({
      action: "hide",
      enabled: false,
    });

    removeQueryAction("q1");
    expect(selectActionBinding(queries(), "q1")).toBeUndefined();
    expect(useNamedQueryStore.getState().queries[0]?.producer.kind).toBe("pipeline");

    upsertQueryAction({ queryId: "q1", action: "label", enabled: true, origin: "user" });
    clearQueryActions();
    expect(bindings()).toHaveLength(0);
  });

  it("returns referentially-stable binding objects for unchanged queries", () => {
    // Guards against an infinite update-depth loop: `useShallow` compares arrays with
    // Object.is, so fresh binding objects per call would break useSyncExternalStore.
    seedQuery({ id: "q1", action: "label", enabled: true, origin: "user" });
    const q = queries()[0]!;

    expect(selectActionBindings([q])[0]).toBe(selectActionBindings([q])[0]);
  });

  it("mints a fresh binding when the query object changes", () => {
    seedQuery({ id: "q1", action: "label", enabled: true, origin: "user" });
    const first = selectActionBindings(queries())[0];

    // Editing the query replaces its object in the store (immutable update).
    setQueryAction("q1", "hide");
    const second = selectActionBindings(queries())[0];

    expect(second).not.toBe(first);
    expect(second?.action).toBe("hide");
  });
});
