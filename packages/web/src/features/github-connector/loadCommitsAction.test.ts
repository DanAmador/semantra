import { beforeEach, describe, expect, it, vi } from "vitest";

const gh = vi.hoisted(() => ({ client: {}, fetchPage: vi.fn() }));
vi.mock("./githubSession", () => ({ githubClient: () => gh, withGithubAccess: (run: (access: unknown) => Promise<unknown>) => run({ gh: gh, exact: true, anonymous: false }) }));

const fetching = vi.hoisted(() => ({ fetchPullCommits: vi.fn() }));
vi.mock("./bundle/fetchBundle", () => fetching);

const dataset = vi.hoisted(() => ({
  isGithubDataset: vi.fn(),
  readGithubBundle: vi.fn(),
  replaceGithubBundle: vi.fn(),
}));
vi.mock("./githubDataset", () => dataset);

const timeline = vi.hoisted(() => ({ buildReleaseTimeline: vi.fn() }));
vi.mock("./timeline/releaseTimeline", () => timeline);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t1"), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { GithubNotFoundError } from "./api/githubFetch";
import { loadCommitsAction } from "./loadCommitsAction";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";

const GITHUB = "imported-acme-one-1";
const OTHER = "imported-graph-2";

const bundle = (commitsLoaded: boolean) => ({
  repository: [{ id: "repo:1", name: "acme/one" }],
  releases: [],
  pulls: [{ id: "pull:12", number: 12, commitsLoaded }],
  people: [],
  commits: [],
});

const node = (datasetId: string, rawId: string, type = "Pull request"): BrainNodeAttributes =>
  ({
    id: `${datasetId}:${rawId}`,
    label: rawId,
    type,
    properties: { [IMPORTED_DATASET_PROPERTY]: datasetId },
  }) as BrainNodeAttributes;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Load commits", () => {
  let current = bundle(false);
  beforeEach(() => {
    vi.clearAllMocks();
    current = bundle(false);
    dataset.isGithubDataset.mockImplementation((id: string) => id === GITHUB);
    dataset.readGithubBundle.mockImplementation((id: string) => (id === GITHUB ? current : undefined));
    dataset.replaceGithubBundle.mockResolvedValue(undefined);
  });

  it("applies to a GitHub pull request whose commits are not loaded", () => {
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "pull:12"))).toBe(true);
  });

  it("does not apply once the commits are loaded", () => {
    current = bundle(true);
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "pull:12"))).toBe(false);
  });

  it("does not apply to another kind of GitHub node, nor to a node of another Dataset", () => {
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "release:v1", "Release"))).toBe(false);
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "person:dana", "Person"))).toBe(false);
    expect(loadCommitsAction.appliesTo!(node(OTHER, "pull:12"))).toBe(false);
    expect(loadCommitsAction.appliesTo!({ id: "Q42", label: "Douglas Adams" } as BrainNodeAttributes)).toBe(false);
  });

  it("fetches the commits, reads the Dataset again and draws its Timeline again", async () => {
    const next = { ...bundle(true), commits: [{ id: "commit:abc", pull: "pull:12" }] };
    fetching.fetchPullCommits.mockResolvedValue(next);
    loadCommitsAction.run({ nodeId: `${GITHUB}:pull:12`, sourceId: GITHUB });
    // Asked again while it loads, it is neither offered nor run twice.
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "pull:12"))).toBe(false);
    loadCommitsAction.run({ nodeId: `${GITHUB}:pull:12`, sourceId: GITHUB });
    await flush();

    expect(fetching.fetchPullCommits).toHaveBeenCalledTimes(1);
    expect(fetching.fetchPullCommits).toHaveBeenCalledWith(gh, current, "pull:12");
    expect(dataset.replaceGithubBundle).toHaveBeenCalledWith(GITHUB, next);
    expect(timeline.buildReleaseTimeline).toHaveBeenCalledWith(GITHUB, next);
    expect(toast.success).toHaveBeenCalledWith("The commits of #12 are in the Scene", { id: "t1" });
  });

  it("says what went wrong, and offers it again", async () => {
    fetching.fetchPullCommits.mockRejectedValue(new GithubNotFoundError());
    loadCommitsAction.run({ nodeId: `${GITHUB}:pull:12`, sourceId: GITHUB });
    await flush();

    expect(toast.dismiss).toHaveBeenCalledWith("t1");
    expect(toast.error).toHaveBeenCalledWith("acme/one is private or does not exist. To read a private repository, connect GitHub and install the App on it.", undefined);
    expect(dataset.replaceGithubBundle).not.toHaveBeenCalled();
    expect(loadCommitsAction.appliesTo!(node(GITHUB, "pull:12"))).toBe(true);
  });
});
