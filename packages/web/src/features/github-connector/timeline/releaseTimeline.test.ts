import { readFileSync } from "node:fs";

import type { GitHubBundle, GitHubBundlePull, GitHubBundleRelease } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { buildReleaseTimeline, releaseHideQueryId, releaseTimelineId } from "./releaseTimeline";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { byQueryResult, filter } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { isUserQuery, queryRole } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";
import { goToBlock } from "@/features/scene/sequence/sequencePlayer";
import { queryClient } from "@/shared/api/queryClient";

const DS = "imported-acme-rocket";

const loadQuery: NamedQuery = {
  id: `remote:${DS}:load`,
  handle: "loadrocket",
  label: "Load rocket",
  origin: "user",
  producer: {
    kind: "remote",
    plan: { kind: "remote", connectorId: "imported", sourceId: DS, sourceName: "rocket", operation: { kind: "load" } },
  },
};

const groupingLine = (id: string, handle: string, enabled: boolean, arrange: boolean): NamedQuery => ({
  id,
  handle,
  origin: "user",
  enabled,
  producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange, outline: arrange },
});

const release = (order: number, tag: string, name = tag): GitHubBundleRelease => ({
  id: tag ? `release:${tag}` : "release:unreleased",
  repository: "repo:acme/rocket",
  name,
  tag,
  releaseOrder: order,
  prerelease: false,
  body: "",
  url: "",
});

const pull = (n: number, releaseId: string, order: number): GitHubBundlePull => ({
  id: `pull:${n}`,
  release: releaseId,
  name: `PR ${n}`,
  number: n,
  releaseOrder: order,
  mergedAt: "",
  label: "",
  labels: "",
  url: "",
  mergeCommit: `sha${n}`,
  commitsLoaded: false,
});

/** `tags` oldest first; the Unreleased stand-in is always present, as the bundle has it. */
const bundleOf = (tags: string[], options: { unreleasedPull?: boolean } = {}): GitHubBundle => {
  const releases = tags.map((tag, i) => release(i + 1, tag));
  const unreleased = release(tags.length + 1, "", "Unreleased");
  return {
    repository: [{ id: "repo:acme/rocket", name: "acme/rocket", description: "", url: "", stars: 0, fetchedAt: "" }],
    releases: [...releases, unreleased],
    pulls: [
      ...releases.map((r, i) => pull(i + 1, r.id, r.releaseOrder)),
      ...(options.unreleasedPull ? [pull(99, unreleased.id, unreleased.releaseOrder)] : []),
    ],
    people: [],
    commits: [],
  };
};

const queries = () => useNamedQueryStore.getState().queries;
const hideQueries = () => queries().filter((q) => q.id.startsWith(`github-release:${DS}:`));
const timeline = () => useSequenceStore.getState().sequences.find((s) => s.id === releaseTimelineId(DS));
const handleOf = (id: string) => queries().find((q) => q.id === id)!.handle;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSequenceStore.getState().clear();
  useNamedQueryStore.getState().upsert(loadQuery);
});

describe("buildReleaseTimeline", () => {
  it("makes one Block per release, oldest first, labelled by tag, under a titled sequence", () => {
    buildReleaseTimeline(DS, bundleOf(["v1.0.0", "v1.1.0", "v2.0.0"]));
    const seq = timeline()!;
    expect(seq.id).toBe(`github-releases:${DS}`);
    expect(seq.title).toBe("Releases · acme/rocket");
    expect(seq.blocks.map((b) => b.label)).toEqual(["v1.0.0", "v1.1.0", "v2.0.0"]);
    expect(seq.blocks.every((b) => b.narration === undefined)).toBe(true);
    expect(new Set(seq.blocks.map((b) => b.id)).size).toBe(3);
  });

  it("labels a release with no tag by its name", () => {
    const bundle = bundleOf(["v1"]);
    bundle.releases[0] = { ...bundle.releases[0]!, tag: "", name: "First cut" };
    buildReleaseTimeline(DS, bundle);
    expect(timeline()!.blocks.map((b) => b.label)).toEqual(["First cut"]);
  });

  it("each Block enables the load query and its release's hide query, and no Grouping (scene-chrome CR9)", () => {
    useNamedQueryStore.getState().upsert(groupingLine("grouping:old", "groupold", false, false));
    useNamedQueryStore.getState().upsert(groupingLine("grouping:on", "groupon", true, true));
    buildReleaseTimeline(DS, bundleOf(["v1", "v2"]));
    const [b1, b2] = timeline()!.blocks;
    expect(b1!.enables).toEqual(["loadrocket", handleOf(releaseHideQueryId(DS, 1))]);
    expect(b2!.enables).toEqual(["loadrocket", handleOf(releaseHideQueryId(DS, 2))]);
  });

  it("names no Grouping in the Unreleased Block either", () => {
    useNamedQueryStore.getState().upsert(groupingLine("grouping:on", "groupon", true, true));
    buildReleaseTimeline(DS, bundleOf(["v1"], { unreleasedPull: true }));
    const blocks = timeline()!.blocks;
    expect(blocks.map((b) => b.label)).toEqual(["v1", "Unreleased"]);
    expect(blocks.at(-1)!.enables).toEqual(["loadrocket"]);
  });

  it("hides, at release k, everything released after k, off the Dataset's load result", () => {
    buildReleaseTimeline(DS, bundleOf(["v1.0.0", "v1.1.0"]));
    const hides = hideQueries();
    expect(hides.map((q) => q.id)).toEqual([`github-release:${DS}:1`, `github-release:${DS}:2`]);
    hides.forEach((q, i) => {
      expect(q).toMatchObject({ action: "hide", enabled: false, origin: "user" });
      expect(q.producer).toEqual({
        kind: "pipeline",
        source: byQueryResult(resultIdForNamedQuery(loadQuery)),
        effectors: [filter("releaseOrder", ">", String(i + 1))],
      });
      expect(queryRole(q)).toBe("structural");
      expect(isUserQuery(q)).toBe(true);
    });
    expect(hides.map((q) => q.handle)).toEqual(["release-v1-0-0", "release-v1-1-0"]);
  });

  it("adds a last Unreleased Block, with no hide query, only when something is unreleased", () => {
    buildReleaseTimeline(DS, bundleOf(["v1", "v2"]));
    expect(timeline()!.blocks.map((b) => b.label)).toEqual(["v1", "v2"]);

    buildReleaseTimeline(DS, bundleOf(["v1", "v2"], { unreleasedPull: true }));
    const blocks = timeline()!.blocks;
    expect(blocks.map((b) => b.label)).toEqual(["v1", "v2", "Unreleased"]);
    expect(blocks[2]!.enables).toEqual(["loadrocket"]);
    expect(hideQueries()).toHaveLength(2);
  });

  it("adds the Unreleased Block for an issue opened since the newest release, with no pull request unreleased", () => {
    const bundle = bundleOf(["v1", "v2"]);
    const issue = {
      id: "issue:7", release: "release:unreleased", name: "Add a parachute", number: 7, releaseOrder: 3, state: "open",
      createdAt: "", label: "", labels: "", comments: 0, url: "", assignees: [], commenters: [], labelIds: [],
    };
    buildReleaseTimeline(DS, { ...bundle, issues: [issue] });
    expect(timeline()!.blocks.map((b) => b.label)).toEqual(["v1", "v2", "Unreleased"]);
  });

  it("activates the Timeline without moving the Scene onto a Block", () => {
    useSequenceStore.getState().addSequence({ id: "mine", title: "Mine", blocks: [] }, { activate: true });
    buildReleaseTimeline(DS, bundleOf(["v1"]));
    const state = useSequenceStore.getState();
    expect(state.activeSequenceId).toBe(releaseTimelineId(DS));
    expect(state.currentBlockIndex).toBeNull();
    expect(state.sequences.map((s) => s.id)).toEqual(["mine", releaseTimelineId(DS)]);
    expect(queries().find((q) => q.id === loadQuery.id)!.enabled).toBeUndefined();
  });

  it("regenerates in place: one sequence, one hide query per release, stable handles", () => {
    buildReleaseTimeline(DS, bundleOf(["v1", "v2", "v3"]));
    const handles = hideQueries().map((q) => q.handle);
    buildReleaseTimeline(DS, bundleOf(["v1", "v2", "v3"]));
    expect(useSequenceStore.getState().sequences).toHaveLength(1);
    expect(hideQueries().map((q) => q.handle)).toEqual(handles);

    buildReleaseTimeline(DS, bundleOf(["v1", "v2"]));
    expect(useSequenceStore.getState().sequences).toHaveLength(1);
    expect(timeline()!.blocks).toHaveLength(2);
    expect(hideQueries().map((q) => q.id)).toEqual([releaseHideQueryId(DS, 1), releaseHideQueryId(DS, 2)]);

    buildReleaseTimeline(DS, bundleOf(["v0", "v1", "v2", "v3"]));
    expect(timeline()!.blocks.map((b) => b.label)).toEqual(["v0", "v1", "v2", "v3"]);
    expect(hideQueries().map((q) => q.handle)).toEqual(["release-v0", "release-v1", "release-v2", "release-v3"]);
    const all = queries().map((q) => q.handle);
    expect(new Set(all).size).toBe(all.length);
    for (const block of timeline()!.blocks) {
      for (const handle of block.enables) expect(all).toContain(handle);
    }
  });

  it("never takes a handle another query holds", () => {
    useNamedQueryStore.getState().upsert({ ...loadQuery, id: "other", handle: "release-v1" });
    buildReleaseTimeline(DS, bundleOf(["v1"]));
    expect(handleOf(releaseHideQueryId(DS, 1))).toBe("release-v12");
    expect(queries().some((q) => q.id === "other")).toBe(true);
  });

  it("with no real releases, removes the Timeline and its hide queries", () => {
    buildReleaseTimeline(DS, bundleOf(["v1", "v2"]));
    buildReleaseTimeline(DS, bundleOf([], { unreleasedPull: true }));
    expect(timeline()).toBeUndefined();
    expect(hideQueries()).toEqual([]);
    expect(queries().some((q) => q.id === loadQuery.id)).toBe(true);
  });

  it("leaves another Dataset's Timeline alone", () => {
    buildReleaseTimeline(DS, bundleOf(["v1"]));
    useNamedQueryStore.getState().upsert({
      ...loadQuery,
      id: "remote:other:load",
      handle: "loadother",
      producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId: "other", sourceName: "o", operation: { kind: "load" } } },
    });
    buildReleaseTimeline("other", bundleOf(["v1"]));
    expect(useSequenceStore.getState().sequences).toHaveLength(2);
    expect(hideQueries()).toHaveLength(1);
    expect(queries().filter((q) => q.id.startsWith("github-release:other:"))).toHaveLength(1);
  });
});

describe("buildReleaseTimeline on an imported GitHub bundle", () => {
  const TEXT = readFileSync(
    new URL("../../../../../core/test/fixtures/github-bundle.json", import.meta.url),
    "utf8",
  );

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    queryClient.clear();
  });

  it("Block 1 hides everything released after the first release, never the repository", async () => {
    const imported = await importGraphFile(
      { name: "acme-rocket.github.json", text: TEXT, datasetName: "GitHub · acme/rocket" },
      { readWith: "github" },
    );
    const bundle = JSON.parse(TEXT) as GitHubBundle;
    buildReleaseTimeline(imported.sourceId, bundle);

    const seq = useSequenceStore.getState().sequences.find((s) => s.id === releaseTimelineId(imported.sourceId))!;
    // The fixture has v1.0.0, v1.1.0 and an unreleased pull.
    expect(seq.blocks.map((b) => b.label)).toEqual(["v1.0.0", "v1.1.0", "Unreleased"]);

    // The import set the live Group by (the bundle's containment); no Block names it, and a
    // visit leaves it as it is (scene-chrome CR9).
    const grouping = useNamedQueryStore.getState().queries.find((q) => q.producer.kind === "grouping")!;
    expect(grouping.producer).toMatchObject({ keys: [{ kind: "relation", relation: "contains" }] });
    expect(seq.blocks.some((b) => b.enables.includes(grouping.handle))).toBe(false);

    const result = await goToBlock(seq, 0);
    expect(result.missingHandles).toEqual([]);
    expect(useNamedQueryStore.getState().queries.find((q) => q.id === grouping.id)).toEqual(grouping);
    const hide = useNamedQueryStore.getState().queries.find((q) => q.id === releaseHideQueryId(imported.sourceId, 1))!;
    expect(hide.enabled).not.toBe(false);
    if (hide.producer.kind !== "pipeline") throw new Error("hide query is a pipeline");

    const brain = useGraphStore.getState().brain;
    const hidden = evaluatePipelineCached(brain, hide.producer.source, hide.producer.effectors).nodes;
    // The importer scopes node ids by the Dataset.
    const local = (id: string) => id.slice(imported.sourceId.length + 1);
    expect([...hidden].map(local).sort()).toEqual(
      [
        "commit:a1",
        "commit:a2",
        "issue:5",
        "issue:6",
        "label:bug",
        "label:docs",
        "milestone:1",
        "person:grace",
        "person:linus",
        "pull:2",
        "pull:3",
        "pull:4",
        "release:unreleased",
        "release:v1.1.0",
      ],
    );
    expect([...hidden].map(local)).not.toContain("repo:acme/rocket");
    expect(brain.graph.hasNode(`${imported.sourceId}:repo:acme/rocket`)).toBe(true);
  });
});
