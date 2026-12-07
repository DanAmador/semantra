import { beforeEach, describe, expect, it } from "vitest";

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { openDatasetWhenInScene } from "./openDatasetWhenInScene";

import { useSceneDataSourceStore, type DataSource } from "@/entities/source/sceneDataSourceStore";

const dataset = (sourceId: string): DataSource => ({
  sourceId,
  sourceName: sourceId,
  connectorId: "wikidata",
  status: "loaded",
  spawnedKinds: new Set(),
});

const attach = (...sourceIds: string[]) =>
  useSceneDataSourceStore.setState({ attachedSources: new Map(sourceIds.map((id) => [id, dataset(id)])) });

const drawer = () => {
  const { open, openedSourceId } = useDatasetsDrawerStore.getState();
  return { open, openedSourceId };
};

describe("openDatasetWhenInScene (#177)", () => {
  beforeEach(() => {
    attach();
    useDatasetsDrawerStore.setState({ open: false, openedSourceId: null });
  });

  it("opens the drawer on a Dataset already in the Scene", () => {
    attach("demo-wikidata");
    openDatasetWhenInScene("demo-wikidata");
    expect(drawer()).toEqual({ open: true, openedSourceId: "demo-wikidata" });
  });

  // An old link boots the app with nothing attached: the Scene attaches its sources after it
  // mounts, after the link has already redirected to it.
  it("waits for the Scene to attach the Dataset, then opens the drawer on it", () => {
    openDatasetWhenInScene("demo-wikidata");
    expect(drawer().open).toBe(false);

    attach("engine");
    expect(drawer().open).toBe(false);

    attach("engine", "demo-wikidata");
    expect(drawer()).toEqual({ open: true, openedSourceId: "demo-wikidata" });

    // Only once: closing it and attaching again leaves it closed.
    useDatasetsDrawerStore.getState().setOpen(false);
    attach("engine");
    attach("engine", "demo-wikidata");
    expect(drawer().open).toBe(false);
  });

  it("stops waiting once the user opens or closes the drawer", () => {
    openDatasetWhenInScene("demo-wikidata");
    useDatasetsDrawerStore.getState().openDataset("engine");
    useDatasetsDrawerStore.getState().setOpen(false);

    attach("demo-wikidata");
    expect(drawer()).toEqual({ open: false, openedSourceId: "engine" });
  });

  it("follows only the latest link", () => {
    openDatasetWhenInScene("first");
    openDatasetWhenInScene("second");

    attach("first");
    expect(drawer().open).toBe(false);
    attach("first", "second");
    expect(drawer()).toEqual({ open: true, openedSourceId: "second" });
  });
});
