import { beforeEach, describe, expect, it } from "vitest";

import { pickGroupingKey, toggleGrouping } from "./groupToggle";

import { groupingQueries } from "@/entities/query/command/groupingCommands";
import type { GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { noteGroupsQueryId } from "@/entities/query/model/noteGroups";
import { groupSinkDescriptorId } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/** A vocabulary whose first `groupingKeyOptions` entry is deterministic: folder, then fields. */
const vocabulary: GroupingKeyVocabulary = {
  fields: [
    { field: "assembly", distinct: 4, covered: 10 },
    { field: "category", distinct: 3, covered: 8 },
  ],
  relations: [{ relation: "contains", count: 12, containment: true }],
  folder: { pathField: "path", folderCount: 5 },
  algorithms: ["louvain"],
};

const EMPTY_VOCABULARY: GroupingKeyVocabulary = {
  fields: [],
  relations: [],
  folder: null,
  algorithms: [],
};

const lines = () => groupingQueries(useNamedQueryStore.getState().queries);

beforeEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("toggleGrouping", () => {
  it("while the notes are grouped by meaning, takes that off and back on, and folder's pick ends it", () => {
    const id = noteGroupsQueryId("vault");
    useNamedQueryStore.getState().upsert({
      id,
      handle: "bymeaning",
      origin: "user",
      enabled: true,
      producer: { kind: "noteGroups", datasetId: "vault", count: 6, groups: [] },
    });
    // Its sinks stand, so it comes back as it was, with nothing to sort again.
    useNamedQueryStore.getState().upsert({
      id: groupSinkDescriptorId(6, "imported-vault:a.md"),
      handle: "a",
      origin: "user",
      enabled: true,
      action: "attract",
      parentId: id,
      producer: { kind: "sink", text: "a", threshold01: 0, limit: 5, scope: "attached-scene" },
    });
    const on = () => useNamedQueryStore.getState().queries.find((query) => query.id === id)!.enabled !== false;

    toggleGrouping(vocabulary);
    expect([on(), lines().length]).toEqual([false, 0]);
    toggleGrouping(vocabulary);
    expect([on(), lines().length]).toEqual([true, 0]);

    pickGroupingKey({ kind: "folder" });
    expect(on()).toBe(false);
    toggleGrouping(vocabulary);
    expect([on(), lines()[0]!.enabled]).toEqual([false, false]);
  });

  it("with no live Group by, sets it on the first key option, enabled", () => {
    toggleGrouping(vocabulary);

    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.id).toBe(LIVE_GROUPING_ID);
    expect(lines()[0]!.origin).toBe("system");
    expect(lines()[0]!.producer.keys).toEqual([{ kind: "folder" }]);
    expect(lines()[0]!.enabled).not.toBe(false);
  });

  it("takes the first key that is not the query lines", () => {
    toggleGrouping({ ...vocabulary, folder: null });
    // With no folder, the vocabulary's first field.
    expect(lines()[0]!.producer.keys).toEqual([{ kind: "field", field: "assembly" }]);
  });

  it("turns the live line off, then on again, without adding a second one", () => {
    toggleGrouping(vocabulary);

    toggleGrouping(vocabulary);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.enabled).toBe(false);
    expect(lines()[0]!.id).toBe(LIVE_GROUPING_ID);

    toggleGrouping(vocabulary);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.enabled).not.toBe(false);
  });

  it("is a no-op when the vocabulary offers no key at all", () => {
    toggleGrouping(EMPTY_VOCABULARY);
    expect(lines()).toHaveLength(0);
  });
});

describe("pickGroupingKey", () => {
  it("sets the live Group by on the key, turned on", () => {
    pickGroupingKey({ kind: "field", field: "assembly" });

    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.id).toBe(LIVE_GROUPING_ID);
    expect(lines()[0]!.enabled).not.toBe(false);
    expect(lines()[0]!.producer.keys).toEqual([{ kind: "field", field: "assembly" }]);
  });

  it("leaves a referenced Grouping as it was: the reference reads a frozen copy, the live line takes the key", () => {
    toggleGrouping(vocabulary);
    const [folderLine] = lines();
    useNamedQueryStore.getState().upsert({
      id: "hide-src",
      handle: "hide-src",
      origin: "user",
      producer: {
        kind: "pipeline",
        source: { kind: "inGroup", grouping: folderLine!.id, group: "src" },
        effectors: [],
      },
    });

    pickGroupingKey({ kind: "field", field: "assembly" });

    const allLines = lines();
    expect(allLines).toHaveLength(2);
    const preserved = allLines.find((l) => l.id !== LIVE_GROUPING_ID);
    expect(preserved?.producer.keys).toEqual([{ kind: "folder" }]);
    const hide = useNamedQueryStore.getState().queries.find((q) => q.id === "hide-src");
    expect(hide?.producer).toMatchObject({ source: { kind: "inGroup", grouping: preserved?.id, group: "src" } });

    const active = allLines.find((l) => l.id === LIVE_GROUPING_ID);
    expect(active?.producer.keys).toEqual([{ kind: "field", field: "assembly" }]);
    expect(active?.enabled).not.toBe(false);
  });
});
