import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_TERRITORY_REACH,
  TERRITORIES_QUERY_ID,
  TERRITORY_REACH_MAX,
  TERRITORY_REACH_MIN,
  selectOutlineHeld,
  selectTerritoryReach,
  setTerritoryReach,
} from "./territoryQuery";

import { setLiveGrouping, groupingFlagHolders, groupingQueries } from "@/entities/query/command/groupingCommands";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isSerializableQuery, isSystemQuery, queryRole } from "@/entities/query/model/queryOrigin";
import { capturableHandles } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { LEGACY_OUTLINE_SPEC } from "@/entities/workspace/legacyTerritories";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";

const territoryRow = () => useNamedQueryStore.getState().queries.find((q) => q.id === TERRITORIES_QUERY_ID);
const queries = () => useNamedQueryStore.getState().queries;

/** The row a scene saved before #124 carries when territories were on. */
const legacyRow = (enabled: boolean, radius = 2.2): NamedQuery => ({
  id: TERRITORIES_QUERY_ID,
  handle: TERRITORIES_QUERY_ID,
  label: "Territories",
  origin: "system",
  role: "system-projection",
  enabled,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  params: { radius, mode: "community" },
});

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
});

describe("the Territories entry: only the reach now (#124)", () => {
  it("reads the default reach when no entry exists", () => {
    expect(selectTerritoryReach(queries())).toBe(DEFAULT_TERRITORY_REACH);
  });

  it("writes the reach to one system row, clamped to the range, never switching anything on", () => {
    setTerritoryReach(2.5);
    expect(territoryRow()?.params?.radius).toBe(2.5);
    expect(territoryRow()?.enabled).toBe(false);
    expect(selectTerritoryReach(queries())).toBe(2.5);

    setTerritoryReach(99);
    expect(selectTerritoryReach(queries())).toBe(TERRITORY_REACH_MAX);
    setTerritoryReach(-1);
    expect(selectTerritoryReach(queries())).toBe(TERRITORY_REACH_MIN);
    expect(queries().filter((q) => q.id === TERRITORIES_QUERY_ID)).toHaveLength(1);
  });

  it("is durable system machinery: serializable, never a user query, never captured into a block", () => {
    setTerritoryReach(2);
    const row = territoryRow()!;
    expect(isSerializableQuery(row)).toBe(true);
    expect(isSystemQuery(row)).toBe(true);
    expect(queryRole(row)).toBe("system-projection");
    expect(capturableHandles([row])).toEqual([]);
  });

  it("paints nothing through derivation (no action binding)", () => {
    setTerritoryReach(2);
    expect(selectActionBindings(queries())).toEqual([]);
  });

  it("saves the reach with the scene", async () => {
    setTerritoryReach(2.2);
    const doc = serializeWorkspace();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(JSON.parse(JSON.stringify(doc)));
    expect(selectTerritoryReach(queries())).toBe(2.2);
    expect(territoryRow()?.enabled).toBe(false);
  });

  it("never replaces a user query that happens to be called territories", () => {
    useNamedQueryStore.getState().upsert({
      id: "q-user",
      handle: "territories",
      origin: "user",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    });
    setTerritoryReach(2);
    expect(queries().map((q) => q.id).sort()).toEqual(["q-user", TERRITORIES_QUERY_ID].sort());
  });
});

describe("selectOutlineHeld: is some Grouping outlining?", () => {
  it("is false with no Grouping, true once one outlines, false again when it is switched off", () => {
    expect(selectOutlineHeld(queries())).toBe(false);
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    expect(selectOutlineHeld(queries())).toBe(true);
    useNamedQueryStore.getState().setEnabled(line.id, false);
    expect(selectOutlineHeld(queries())).toBe(false);
  });
});

describe("migrating a scene saved with territories on (before #124)", () => {
  // The migration runs inside `hydrateWorkspace` (`entities/workspace/legacyTerritories.ts`), so it
  // is part of every load; the pure rules are tested there.
  const savedWith = async (saved: NamedQuery[]) => {
    useNamedQueryStore.getState().setAll(saved);
    const doc = JSON.parse(JSON.stringify(serializeWorkspace())) as ReturnType<typeof serializeWorkspace>;
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
  };

  it("loads as a `group by community` line that outlines but does not arrange, the entry off with its reach", async () => {
    await savedWith([legacyRow(true, 3)]);

    const lines = groupingQueries(queries());
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(groupingSpecKey(line.producer)).toBe(groupingSpecKey(LEGACY_OUTLINE_SPEC));
    expect(line.producer.outline).toBe(true);
    expect(line.producer.arrange).toBe(false);
    expect(groupingFlagHolders(queries()).outline?.id).toBe(line.id);
    expect(territoryRow()?.enabled).toBe(false);
    expect(selectTerritoryReach(queries())).toBe(3);
  });

  it("leaves a scene alone whose old entry was off", async () => {
    await savedWith([legacyRow(false)]);
    expect(groupingQueries(queries())).toHaveLength(0);
  });

  it("keeps a Grouping that already outlines", async () => {
    const folder = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await savedWith([...queries(), legacyRow(true)]);
    expect(groupingQueries(queries()).map((q) => q.id)).toEqual([folder.id]);
    expect(territoryRow()?.enabled).toBe(false);
  });

  it("migrates only at load: the territory module itself never turns an entry into a Grouping", () => {
    useNamedQueryStore.getState().upsert(legacyRow(true));
    expect(groupingQueries(queries())).toHaveLength(0);
  });
});
