import { afterEach, describe, expect, it, vi } from "vitest";

import { registerTiedSources, tiedSourcesOf } from "./beforeDetach";
import { runQueryCommand } from "./runQueryCommand";

// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

const undos: (() => void)[] = [];
afterEach(() => {
  for (const undo of undos.splice(0)) undo();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  vi.restoreAllMocks();
});

describe("the sources that leave the Scene with a source", () => {
  it("asks every listener, says when one fails, and goes on with the rest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failure = new Error("could not name");
    const after = vi.fn(() => ["opened-1", "opened-1", "opened-2"]);
    undos.push(
      registerTiedSources(() => {
        throw failure;
      }),
      registerTiedSources(after),
    );

    expect(tiedSourcesOf("imported-folder-1")).toEqual(["opened-1", "opened-2"]);
    expect(after).toHaveBeenCalledWith("imported-folder-1");
    expect(warn).toHaveBeenCalledWith(expect.any(String), "imported-folder-1", failure);
  });

  it("detaches the source though a listener failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    undos.push(
      registerTiedSources(() => {
        throw new Error("could not name");
      }),
    );
    useSceneDataSourceStore.getState().attachSource("imported-folder-1", "Vault · project", "imported");

    await runQueryCommand({ family: "structural", kind: "detach", sourceId: "imported-folder-1" });
    expect(useSceneDataSourceStore.getState().attachedSources.has("imported-folder-1")).toBe(false);
  });
});
