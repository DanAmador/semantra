import { beforeEach, describe, expect, it } from "vitest";

import {
  foldLegacyLabelRows,
  isRowLabelActive,
  toggleRowLabel,
} from "./rowLabelCommands";
import type { QueryListItem } from "./useQueryRegistry";


import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const pipeline = (id: string, handle: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  ...extra,
});

const row = (id: string): QueryListItem =>
  ({ id, type: "named", badge: "query", label: id }) as QueryListItem;

/**
 * The row `useQueryRegistry` mints for a `label` binding — the shape shared by a
 * `labelsEnabled` query and a `label`-action query, which is exactly why the toggle
 * must route on the query and not on this badge.
 */
const labelBadgeRow = (id: string): QueryListItem =>
  ({ id, type: "appearance", badge: "label", label: id }) as QueryListItem;

const labelsEnabledOf = (id: string): boolean | undefined =>
  useNamedQueryStore.getState().queries.find((q) => q.id === id)?.labelsEnabled;

describe("isRowLabelActive", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());

  it("is false for a row that has not opted in", () => {
    useNamedQueryStore.getState().setAll([pipeline("q", "q")]);
    expect(isRowLabelActive(row("q"))).toBe(false);
  });

  it("is true for a row that opted in with no ancestor veto", () => {
    useNamedQueryStore.getState().setAll([pipeline("q", "q", { labelsEnabled: true })]);
    expect(isRowLabelActive(row("q"))).toBe(true);
  });

  it("is false when an ancestor vetoes, even though the row's own flag is true", () => {
    useNamedQueryStore
      .getState()
      .setAll([
        pipeline("parent", "parent", { labelsEnabled: false }),
        pipeline("child", "child", { parentId: "parent", labelsEnabled: true }),
      ]);
    // The derivation gate drops this row's label binding, so the indicator must not claim on.
    expect(isRowLabelActive(row("child"))).toBe(false);
  });
});

describe("toggleRowLabel", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());

  it("turns an opted-out row on", () => {
    useNamedQueryStore.getState().setAll([pipeline("q", "q")]);
    toggleRowLabel(row("q"));
    expect(labelsEnabledOf("q")).toBe(true);
    expect(isRowLabelActive(row("q"))).toBe(true);
  });

  it("turns an active row off", () => {
    useNamedQueryStore.getState().setAll([pipeline("q", "q", { labelsEnabled: true })]);
    toggleRowLabel(row("q"));
    expect(labelsEnabledOf("q")).toBe(false);
    expect(isRowLabelActive(row("q"))).toBe(false);
  });

  it("lifts an ancestor veto so turning a child on is never a silent no-op", () => {
    useNamedQueryStore
      .getState()
      .setAll([
        pipeline("parent", "parent", { labelsEnabled: false }),
        pipeline("child", "child", { parentId: "parent", labelsEnabled: true }),
      ]);

    toggleRowLabel(row("child"));

    expect(labelsEnabledOf("child")).toBe(true);
    // Cleared to `undefined`, not `true`: the parent stops vetoing without opting itself in.
    expect(labelsEnabledOf("parent")).toBeUndefined();
    expect(isRowLabelActive(row("child"))).toBe(true);
    expect(isRowLabelActive(row("parent"))).toBe(false);
  });

  it("round-trips: on then off returns to hidden", () => {
    useNamedQueryStore.getState().setAll([pipeline("q", "q")]);
    toggleRowLabel(row("q"));
    toggleRowLabel(row("q"));
    expect(isRowLabelActive(row("q"))).toBe(false);
  });

  // The reported bug: a `labelsEnabled` query mints its own appearance row badged
  // "label", indistinguishable from a `label`-action row. Routing on the badge sent
  // this to removeQueryAction, which stripped the query's real action and left the
  // flag set, so the T stayed lit and the query was quietly broken.
  it("turns off a label-badged row that came from the T flag, without touching its action", () => {
    useNamedQueryStore
      .getState()
      .setAll([pipeline("path1", "path1", { action: "highlight", labelsEnabled: true })]);

    expect(isRowLabelActive(labelBadgeRow("path1"))).toBe(true);
    toggleRowLabel(labelBadgeRow("path1"));

    expect(isRowLabelActive(labelBadgeRow("path1"))).toBe(false);
    expect(labelsEnabledOf("path1")).toBe(false);
    // The query's own action survives: the T governs labels, nothing else.
    expect(useNamedQueryStore.getState().queries[0]!.action).toBe("highlight");
  });

  it("round-trips a label-badged flag row: off then on again", () => {
    useNamedQueryStore
      .getState()
      .setAll([pipeline("path1", "path1", { action: "highlight", labelsEnabled: true })]);

    toggleRowLabel(labelBadgeRow("path1"));
    toggleRowLabel(labelBadgeRow("path1"));

    expect(isRowLabelActive(labelBadgeRow("path1"))).toBe(true);
    expect(useNamedQueryStore.getState().queries[0]!.action).toBe("highlight");
  });

  // A query whose own action IS `label` has no flag to clear, so dropping the action
  // stays the only way off. Kept distinct from the flag case above.
  it("removes the action for a row whose own action is label", () => {
    useNamedQueryStore.getState().setAll([pipeline("selfLabel", "selfLabel", { action: "label" })]);

    expect(isRowLabelActive(labelBadgeRow("selfLabel"))).toBe(true);
    toggleRowLabel(labelBadgeRow("selfLabel"));

    expect(useNamedQueryStore.getState().queries[0]!.action).toBeUndefined();
    expect(isRowLabelActive(labelBadgeRow("selfLabel"))).toBe(false);
  });
});

describe("foldLegacyLabelRows", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());

  it("folds an unreferenced legacy label child into its parent", () => {
    const parent = pipeline("parent", "parent");
    const legacyLabel = pipeline("label:parent", "parent-label", {
      action: "label",
      parentId: parent.id,
      enabled: true,
    });
    useNamedQueryStore.getState().setAll([parent, legacyLabel]);

    foldLegacyLabelRows();

    expect(useNamedQueryStore.getState().queries).toEqual([
      expect.objectContaining({ id: parent.id, labelsEnabled: true }),
    ]);
  });

  it("keeps a legacy label row when another query references its immutable handle", () => {
    const parent = pipeline("parent", "parent");
    const legacyLabel = pipeline("label:parent", "parent-label", {
      action: "label",
      parentId: parent.id,
    });
    const dependent = pipeline("dependent", "dependent", {
      producer: {
        kind: "pipeline",
        source: { kind: "byQueryResult", queryId: "named:label:parent" },
        effectors: [],
      },
    });
    useNamedQueryStore.getState().setAll([parent, legacyLabel, dependent]);

    foldLegacyLabelRows();

    expect(useNamedQueryStore.getState().queries.map((query) => query.id)).toEqual([
      parent.id,
      legacyLabel.id,
      dependent.id,
    ]);
  });
});
