// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// runSceneRestore is imported by SceneRoute but never touched by the hook
// under test; stub it so importing the module has no side effects.
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({
  runSceneRestore: vi.fn(),
}));

import { useDefaultSourceInitialization } from "./SceneRoute";

import "@/entities/query/lib/connectors";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

describe("useDefaultSourceInitialization (Wikidata is always attached)", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
  });

  afterEach(() => {
    // RTL has no auto-cleanup: a prior test's hook would re-fire on the next test's store writes.
    cleanup();
    useSceneDataSourceStore.getState().clearAll();
  });

  it('attaches the client-side Wikidata source as "Wikidata" in a fresh Scene', () => {
    const { unmount } = renderHook(() => useDefaultSourceInitialization());

    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.get("demo-wikidata")).toMatchObject({ connectorId: "wikidata", sourceName: "Wikidata" });

    unmount();
  });

  it("keeps a session-only imported source attached while attaching Wikidata", () => {
    useSceneDataSourceStore
      .getState()
      .attachSource("imported-sample-abc123", "sample", "imported");

    const { unmount } = renderHook(() => useDefaultSourceInitialization());

    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.has("imported-sample-abc123")).toBe(true);
    expect(attached.get("demo-wikidata")?.connectorId).toBe("wikidata");

    unmount();
  });

  it("leaves a Wikidata source attached under another id untouched, with no second one", () => {
    useSceneDataSourceStore
      .getState()
      .attachSource("8a7e0c52-0000-4000-8000-000000000000", "Wikidata", "wikidata");

    const { unmount } = renderHook(() => useDefaultSourceInitialization());

    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.size).toBe(1);
    expect(attached.has("demo-wikidata")).toBe(false);

    unmount();
  });

  it("attaches one Wikidata source across two mounts", () => {
    const first = renderHook(() => useDefaultSourceInitialization());
    const second = renderHook(() => useDefaultSourceInitialization());

    const wikidata = Array.from(useSceneDataSourceStore.getState().attachedSources.values()).filter(
      (source) => source.connectorId === "wikidata",
    );
    expect(wikidata).toHaveLength(1);

    first.unmount();
    second.unmount();
  });
});
