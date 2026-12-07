// @vitest-environment jsdom
import type { GitHubBundle } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import BUNDLE_TEXT from "../../../../core/test/fixtures/github-bundle.json?raw";

import {
  githubDatasetName,
  importGithubBundle,
  isGithubDataset,
  readGithubBundle,
  replaceGithubBundle,
} from "./githubDataset";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { nodeLink } from "@/features/scene/panels/modules/NodeDetails/nodeLink";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
  useDatasetsDrawerStore.getState().setOpen(false);
});

const fixture = (): GitHubBundle => JSON.parse(BUNDLE_TEXT) as GitHubBundle;
/** Import the fixture; its Dataset id. */
const importFixture = async (): Promise<ImportedDatasetId> =>
  (await importGithubBundle(fixture())) as ImportedDatasetId;

const graph = () => useGraphStore.getState().brain.graph;
const sceneKinds = (): string[] => {
  const kinds = new Set<string>();
  graph().forEachNode((_node, attributes) => kinds.add(String(attributes.type)));
  return [...kinds].sort();
};

describe("importGithubBundle", () => {
  it("imports the bundle as one Dataset read with GitHub, every kind in the Scene", async () => {
    const datasetId = await importFixture();

    expect([...useImportedDatasetStore.getState().datasets.keys()]).toEqual([datasetId]);
    const dataset = getImportedDataset(datasetId)!;
    expect(dataset.name).toBe(githubDatasetName("acme/rocket"));
    expect(dataset.files.map((file) => file.name)).toEqual(["acme-rocket.github.json"]);
    expect(isGithubDataset(datasetId)).toBe(true);
    expect(readGithubBundle(datasetId)).toEqual(fixture());
    expect(sceneKinds()).toEqual(["Commit", "Issue", "Label", "Milestone", "Person", "Pull request", "Release", "Repository"]);
    expect(useDatasetsDrawerStore.getState().markedSourceIds).toEqual([datasetId]);
  });

  it("gives every pull request, issue, person and label its page on GitHub to open", async () => {
    const datasetId = await importFixture();
    const linkOf = (id: string) => {
      const sceneId = importedSceneId(datasetId, id);
      return nodeLink(sceneId, { ...graph().getNodeAttributes(sceneId) });
    };
    expect(linkOf("pull:2")).toBe("https://github.com/acme/rocket/pull/2");
    expect(linkOf("issue:5")).toBe("https://github.com/acme/rocket/issues/5");
    expect(linkOf("person:ada")).toBe("https://github.com/ada");
    expect(linkOf("label:bug")).toBe("https://github.com/acme/rocket/labels/bug");
    expect(linkOf("repo:acme/rocket")).toBe("https://github.com/acme/rocket");
  });

  it("reads the same repository again in place instead of importing a second Dataset", async () => {
    const datasetId = await importFixture();
    expect(graph().hasNode(importedSceneId(datasetId, "pull:4"))).toBe(true);
    const again = fixture();
    again.pulls = again.pulls.filter((pull) => pull.id !== "pull:4");

    await expect(importGithubBundle(again)).resolves.toBe(datasetId);

    expect([...useImportedDatasetStore.getState().datasets.keys()]).toEqual([datasetId]);
    expect(readGithubBundle(datasetId)!.pulls.map((pull) => pull.id)).not.toContain("pull:4");
    expect(graph().hasNode(importedSceneId(datasetId, "pull:4"))).toBe(false);
  });
});

describe("replaceGithubBundle", () => {
  it("reads one more commit into the same Dataset", async () => {
    const datasetId = await importFixture();
    const bundle = fixture();
    bundle.commits.push({
      id: "commit:new",
      pull: "pull:3",
      author: "person:ada",
      name: "One more",
      sha: "new",
      releaseOrder: 2,
      date: "2026-02-03T09:00:00Z",
      url: "https://github.com/acme/rocket/commit/new",
    });

    await replaceGithubBundle(datasetId, bundle);

    expect([...useImportedDatasetStore.getState().datasets.keys()]).toEqual([datasetId]);
    expect(readGithubBundle(datasetId)!.commits.map((commit) => commit.id)).toContain("commit:new");
    expect(graph().getNodeAttribute(importedSceneId(datasetId, "commit:new"), "type")).toBe("Commit");
  });

  it("is not a GitHub Dataset when something else read it", () => {
    expect(isGithubDataset("imported-nothing")).toBe(false);
    expect(readGithubBundle("imported-nothing")).toBeUndefined();
  });
});
