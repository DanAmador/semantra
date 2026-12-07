import { beforeEach, describe, expect, it } from "vitest";

import { useSessionQueryActivityStore } from "./sessionQueryActivityStore";

/** PG1: a transient, unpersisted session flag the quick-start rail's gate ORs
 * against `sceneIsEmpty`. Default false; `markQueryRun` flips it and never resets. */
describe("sessionQueryActivityStore (PG1)", () => {
  beforeEach(() => {
    useSessionQueryActivityStore.setState({ hasRunQuery: false });
  });

  it("defaults hasRunQuery to false", () => {
    expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(false);
  });

  it("markQueryRun flips hasRunQuery to true", () => {
    useSessionQueryActivityStore.getState().markQueryRun();
    expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(true);
  });

  it("markQueryRun is idempotent once already true", () => {
    useSessionQueryActivityStore.getState().markQueryRun();
    useSessionQueryActivityStore.getState().markQueryRun();
    expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(true);
  });

  it("does not expose a reset/persist surface (transient by construction)", () => {
    const state = useSessionQueryActivityStore.getState();
    expect(Object.keys(state).sort()).toEqual(["hasRunQuery", "markQueryRun"]);
  });
});
