import { describe, expect, it } from "vitest";

import {
  LEGACY_OUTLINE_SPEC,
  TERRITORIES_QUERY_ID,
  migrateLegacyTerritoryQueries,
} from "./legacyTerritories";

import { groupingSpecKey, resolveGroupingFlagHolders, type GroupingProducer } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { liveGroupingQuery } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";

/** The territory entry as a build before #124 saved it. */
const territoryEntry = (enabled: boolean, radius = 2.2): NamedQuery => ({
  id: TERRITORIES_QUERY_ID,
  handle: TERRITORIES_QUERY_ID,
  label: "Territories",
  origin: "system",
  role: "system-projection",
  enabled,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  params: { radius, mode: "community" },
});

const userQuery: NamedQuery = {
  id: "q-user",
  handle: "groupcommunity",
  label: "notes",
  origin: "user",
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
};

const groupings = (queries: readonly NamedQuery[]) =>
  queries.filter((query): query is NamedQuery & { producer: GroupingProducer } => query.producer.kind === "grouping");

describe("migrateLegacyTerritoryQueries: a scene saved before #124 with territories on", () => {
  it("gains the live Group by, `group by community`, that outlines but does not arrange; the old entry is switched off and keeps the reach", () => {
    const migrated = migrateLegacyTerritoryQueries([userQuery, territoryEntry(true, 2.2)]);
    const lines = groupings(migrated);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(groupingSpecKey(line.producer)).toBe(groupingSpecKey(LEGACY_OUTLINE_SPEC));
    expect(line.producer.outline).toBe(true);
    expect(line.producer.arrange).toBe(false);
    expect(line.id).toBe(LIVE_GROUPING_ID);
    expect(line.origin).toBe("system");
    expect(line.label).toBe("group by community");
    expect(line.handle).toBe("groupby");
    expect(new Set(migrated.map((query) => query.handle)).size).toBe(migrated.length);
    expect(resolveGroupingFlagHolders(lines, (query) => query.producer).outline).toBe(line);

    const entry = migrated.find((query) => query.id === TERRITORIES_QUERY_ID)!;
    expect(entry.enabled).toBe(false);
    expect(entry.params?.radius).toBe(2.2);
  });

  it("mints a listed outline line beside a Grouping that does not outline, for the migration to fold into the live one", () => {
    const arranging: NamedQuery = {
      id: "grouping:folder",
      handle: "groupfolder",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: false },
    };
    const lines = groupings(migrateLegacyTerritoryQueries([arranging, territoryEntry(true)]));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ origin: "user", producer: { outline: true, arrange: false } });
    expect(lines[1]!.id).not.toBe(LIVE_GROUPING_ID);
  });

  it("adds nothing beside the live Group by; it only switches the entry off", () => {
    const live = liveGroupingQuery({ keys: [{ kind: "folder" }] }, new Set());
    const migrated = migrateLegacyTerritoryQueries([live, territoryEntry(true)]);
    expect(groupings(migrated).map((query) => query.id)).toEqual([LIVE_GROUPING_ID]);
    expect(migrated.find((query) => query.id === TERRITORIES_QUERY_ID)?.enabled).toBe(false);
  });

  it("is a no-op for a scene whose entry was off, or that has none", () => {
    const off = [userQuery, territoryEntry(false)];
    expect(migrateLegacyTerritoryQueries(off)).toBe(off);
    const none = [userQuery];
    expect(migrateLegacyTerritoryQueries(none)).toBe(none);
  });

  it("adds nothing when a Grouping already outlines; it only switches the entry off", () => {
    const folder: NamedQuery = {
      id: "grouping:folder",
      handle: "groupfolder",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    };
    const migrated = migrateLegacyTerritoryQueries([folder, territoryEntry(true)]);
    expect(groupings(migrated).map((query) => query.id)).toEqual(["grouping:folder"]);
    expect(migrated.find((query) => query.id === TERRITORIES_QUERY_ID)?.enabled).toBe(false);
  });

  it("is idempotent", () => {
    const once = migrateLegacyTerritoryQueries([userQuery, territoryEntry(true)]);
    expect(migrateLegacyTerritoryQueries(once)).toBe(once);
  });
});
