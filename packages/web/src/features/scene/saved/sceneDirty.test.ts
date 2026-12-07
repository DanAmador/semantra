import { beforeEach, describe, expect, it } from "vitest";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSourceBindingStore } from "@/entities/source/sourceBindingStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

beforeEach(() => useSceneSessionStore.setState({ dirty: false, revision: 0 }));

describe("the Scene's unsaved flag (#215)", () => {
  it("is set when a query is removed or a Dataset attached, and cleared by markClean", () => {
    useSourceBindingStore.setState({ attachedSources: new Map() });
    expect(useSceneSessionStore.getState().dirty).toBe(true);
    useSceneSessionStore.getState().markClean();
    expect(useSceneSessionStore.getState().dirty).toBe(false);
    useNamedQueryStore.setState({ queries: [] });
    expect(useSceneSessionStore.getState().dirty).toBe(true);
  });

  it("stays dirty when an edit lands after the revision a Save took", () => {
    useNamedQueryStore.setState({ queries: [] });
    const revision = useSceneSessionStore.getState().revision;
    useNamedQueryStore.setState({ queries: [] });
    useSceneSessionStore.getState().markClean(revision);
    expect(useSceneSessionStore.getState().dirty).toBe(true);
    useSceneSessionStore.getState().markClean(useSceneSessionStore.getState().revision);
    expect(useSceneSessionStore.getState().dirty).toBe(false);
  });
});
