import { beforeEach, describe, expect, it } from "vitest";

import {
  selectRestorableQueries,
  shouldRunRestorableQueryOnMount,
} from "./restoreQueries";
import { setStructuralEnabled } from "./structuralQueryControls";

import { byId } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  hydrateWorkspace,
  serializeWorkspace,
} from "@/entities/workspace/workspaceDoc";

/** A serializable `selection:` pipeline, the active-query round-trip subject. */
const selectionQuery = (overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id: "selection:current",
  handle: "selection",
  label: "Selection",
  origin: "user",
  producer: {
    kind: "pipeline",
    source: byId(["n1"]),
    effectors: [],
  },
  ...overrides,
});

const connectorQuery = (overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id: "wikidata:seed:Q42",
  handle: "wikidataseedq42",
  label: "Seed Wikidata: Douglas Adams",
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "source-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: "Q42", label: "Douglas Adams" },
        depth: 0,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
  ...overrides,
});

describe("restoreQueries", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().setActiveQuery(null);
  });

  // The durable `active: true` flag is the source of truth for the active
  // query; the selectionLayers store is a runtime index re-derived on hydrate.
  describe("active-query round-trip", () => {
    it("survives export → restore and re-hydrates activeQueryId", async () => {
      useNamedQueryStore.getState().upsert(selectionQuery({ active: true }));

      const doc = serializeWorkspace();
      expect(doc.namedQueries.find((q) => q.id === "selection:current")?.active).toBe(
        true,
      );

      await hydrateWorkspace(doc);

      expect(
        useNamedQueryStore.getState().queries.find((q) => q.id === "selection:current")
          ?.active,
      ).toBe(true);
      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBe("selection:current");
    });

    it("a doc with zero active queries yields activeQueryId === null", async () => {
      useNamedQueryStore.getState().upsert(selectionQuery());
      const doc = serializeWorkspace();

      // Seed a stale index to prove hydrate clears it when nothing is active.
      useNamedQueryStore.getState().setActiveQuery("selection:current");

      await hydrateWorkspace(doc);

      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBeNull();
    });
  });

  it("round-trips a disabled query through workspace serialization", async () => {
    useNamedQueryStore.getState().upsert(connectorQuery({ enabled: false }));

    const doc = serializeWorkspace();
    expect(doc.namedQueries[0]?.enabled).toBe(false);

    await hydrateWorkspace(doc);

    expect(useNamedQueryStore.getState().queries[0]?.enabled).toBe(false);
  });

  it("keeps disabled queries selectable but skips running them on mount", () => {
    const disabled = connectorQuery({ enabled: false });

    expect(selectRestorableQueries([disabled])).toEqual([disabled]);
    expect(shouldRunRestorableQueryOnMount(disabled)).toBe(false);
    expect(shouldRunRestorableQueryOnMount(connectorQuery())).toBe(true);
  });

  it("restores a remote expansion even when it has a provenance parent", () => {
    const expansion = connectorQuery({
      id: "wikidata:expand:Q1",
      parentId: "wikidata:seed:Q1",
    });

    expect(selectRestorableQueries([expansion])).toEqual([expansion]);
  });

  it("persists setStructuralEnabled changes on the stored query", async () => {
    const query = connectorQuery();
    const store = useNamedQueryStore.getState();
    store.upsert(query);
    store.setStatus(query.handle, {
      state: "done",
      enabled: true,
      materializations: [],
    });

    await setStructuralEnabled(query.id, false);

    expect(useNamedQueryStore.getState().queries[0]?.enabled).toBe(false);
  });
});
