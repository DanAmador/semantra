import { beforeEach, describe, expect, it } from "vitest";

import { firstFetchedSourceId, useSceneDataSourceStore } from "./sceneDataSourceStore";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

beforeEach(() => {
  useSceneDataSourceStore.getState().clearAll();
});

const firstFetched = () => firstFetchedSourceId(useSceneDataSourceStore.getState().attachedSources);

describe("firstFetchedSourceId (the Scene's default target, never a session-only file)", () => {
  it("skips an imported file attached before the Wikidata source", () => {
    const store = useSceneDataSourceStore.getState();
    store.attachSource("imported-sample-abc123", "sample", "imported");
    store.attachSource("demo-wikidata", "Wikidata", "wikidata");
    expect(firstFetched()).toBe("demo-wikidata");
  });

  it("is null when only session-only sources are attached", () => {
    useSceneDataSourceStore.getState().attachSource("imported-sample-abc123", "sample", "imported");
    expect(firstFetched()).toBeNull();
  });

  it("keeps the first fetched binding otherwise", () => {
    const store = useSceneDataSourceStore.getState();
    store.attachSource("wd-1", "Wikidata", "wikidata");
    store.attachSource("wd-2", "Wikidata (second)", "wikidata");
    expect(firstFetched()).toBe("wd-1");
  });
});
