import type { ReadyMapping } from "../readyMappings";

/**
 * The GitHub Connector's Ready mapping. The Connector's fetch code flattens a repository's
 * releases, merged pull requests, issues, their people and labels and (once a pull request is
 * expanded) its commits into one bundle, `GitHubBundle` below, and this Mapping reads it: the
 * repository contains its releases, a release the pull requests and issues that came with it, a
 * pull request its commits, so the Dataset has a Hierarchy; people, labels and milestones link
 * across it, a pull request links the issues it closes, and an issue the issues and pull requests
 * GitHub recorded mentioning it.
 *
 * Every record carries `releaseOrder`, the 1-based position of the release it first appears in
 * (a person's or a label's is their first release), which the release Timeline hides by. Ids are
 * prefixed by kind (`release:v1.4.0`, `pull:812`, `issue:640`, `person:octocat`, `label:bug`,
 * `milestone:3`, `commit:<sha>`) so they never collide. Pull requests and issues share GitHub's numbering, so
 * `pull:N` and `issue:N` never name the same number.
 */

/** The repository the bundle was fetched from. */
export interface GitHubBundleRepository {
  id: string;
  name: string;
  description: string;
  url: string;
  stars: number;
  /** The newest releases fetched, oldest first; `Load older` fetches before the first. */
  fetchedAt: string;
}

export interface GitHubBundleRelease {
  id: string;
  repository: string;
  /** The release before it; absent on the oldest fetched. */
  previous?: string;
  name: string;
  /** Its git tag; "" for the Unreleased stand-in. */
  tag: string;
  releaseOrder: number;
  publishedAt?: string;
  prerelease: boolean;
  body: string;
  url: string;
}

export interface GitHubBundlePull {
  id: string;
  release: string;
  author?: string;
  name: string;
  number: number;
  releaseOrder: number;
  mergedAt: string;
  /** The first label, for grouping; "" when it has none. */
  label: string;
  /** Every label, comma separated. */
  labels: string;
  url: string;
  /** Its merge commit, to place it in a release. */
  mergeCommit: string;
  /** Its commits have been fetched into the bundle. */
  commitsLoaded: boolean;
  /** The people assigned to it (`person:` ids). Absent in bundles fetched before issues were. */
  assignees?: string[];
  /** The people who commented on it, its author too when they did. */
  commenters?: string[];
  /** Its labels (`label:` ids). */
  labelIds?: string[];
  /**
   * The issues it closes (`issue:` ids): GitHub's own record when fetched with a token, else its
   * closing keywords in its description.
   */
  closes?: string[];
  /** Its milestone (`milestone:` id). */
  milestone?: string;
}

/** An issue: one opened, or closed, in the window of the releases fetched. */
export interface GitHubBundleIssue {
  id: string;
  /** The release it came with: the one its closing pull request shipped in, else the first published after it was opened. */
  release: string;
  author?: string;
  name: string;
  number: number;
  releaseOrder: number;
  /** `open` or `closed`. */
  state: string;
  createdAt: string;
  closedAt?: string;
  /** The first label, for grouping; "" when it has none. */
  label: string;
  /** Every label, comma separated. */
  labels: string;
  comments: number;
  url: string;
  assignees: string[];
  commenters: string[];
  labelIds: string[];
  /** Its milestone (`milestone:` id). */
  milestone?: string;
  /**
   * The issues (`issue:` ids) and pull requests (`pull:` ids) GitHub recorded mentioning it (its
   * cross-referenced events), of this repository and in the bundle. Fetched with a token only.
   */
  mentionedInIssues?: string[];
  mentionedInPulls?: string[];
}

/** A milestone, named by the pull requests and issues in it. */
export interface GitHubBundleMilestone {
  id: string;
  /** Its title. */
  name: string;
  number: number;
  /** `open` or `closed`. */
  state: string;
  dueOn?: string;
  description: string;
  /** The first release anything in it came with. */
  releaseOrder: number;
  url: string;
}

/** A label, shared by the pull requests and issues that carry it. */
export interface GitHubBundleLabel {
  id: string;
  name: string;
  /** Its colour as GitHub keeps it, six hex digits without `#`. */
  color: string;
  description: string;
  releaseOrder: number;
  url: string;
}

export interface GitHubBundlePerson {
  id: string;
  name: string;
  releaseOrder: number;
  url: string;
  avatarUrl: string;
}

export interface GitHubBundleCommit {
  id: string;
  pull: string;
  author?: string;
  name: string;
  sha: string;
  releaseOrder: number;
  date: string;
  url: string;
}

/** One repository flattened for {@link GITHUB_READY_MAPPING}. */
export interface GitHubBundle {
  repository: GitHubBundleRepository[];
  releases: GitHubBundleRelease[];
  pulls: GitHubBundlePull[];
  people: GitHubBundlePerson[];
  commits: GitHubBundleCommit[];
  /** Absent in bundles fetched before issues were; read as none. */
  issues?: GitHubBundleIssue[];
  labels?: GitHubBundleLabel[];
  /** Absent in bundles fetched before milestones were; read as none. */
  milestones?: GitHubBundleMilestone[];
}

const collection = (key: string) => [{ file: 0, key, id: { from: "field" as const, field: "id" } }];

export const GITHUB_READY_MAPPING: ReadyMapping = {
  id: "github",
  name: "GitHub",
  // Its keys alone: a repository with no release or no merged pull request (most personal ones)
  // has empty lists, and an empty list has no record to carry a field.
  shape: [{ keys: ["repository", "releases", "pulls", "people", "commits"] }],
  mapping: {
    version: 2,
    fileCount: 1,
    kinds: [
      { name: "Repository", collections: collection("repository") },
      { name: "Release", collections: collection("releases") },
      { name: "Pull request", collections: collection("pulls") },
      { name: "Person", collections: collection("people") },
      { name: "Commit", collections: collection("commits") },
      { name: "Issue", collections: collection("issues") },
      { name: "Label", collections: collection("labels") },
      { name: "Milestone", collections: collection("milestones") },
    ],
    relations: [
      { kind: "Release", field: "repository", target: "Repository", name: "contains", parent: true },
      { kind: "Pull request", field: "release", target: "Release", name: "contains", parent: true },
      { kind: "Commit", field: "pull", target: "Pull request", name: "contains", parent: true },
      { kind: "Release", field: "previous", target: "Release", name: "follows" },
      { kind: "Pull request", field: "author", target: "Person", name: "opened by" },
      { kind: "Commit", field: "author", target: "Person", name: "authored by" },
      { kind: "Issue", field: "release", target: "Release", name: "contains", parent: true },
      { kind: "Issue", field: "author", target: "Person", name: "opened by" },
      { kind: "Issue", field: "assignees", target: "Person", name: "assigned to" },
      { kind: "Pull request", field: "assignees", target: "Person", name: "assigned to" },
      { kind: "Issue", field: "commenters", target: "Person", name: "commented on by" },
      { kind: "Pull request", field: "commenters", target: "Person", name: "commented on by" },
      { kind: "Issue", field: "labelIds", target: "Label", name: "labelled" },
      { kind: "Pull request", field: "labelIds", target: "Label", name: "labelled" },
      { kind: "Pull request", field: "closes", target: "Issue", name: "closes" },
      { kind: "Issue", field: "milestone", target: "Milestone", name: "in milestone" },
      { kind: "Pull request", field: "milestone", target: "Milestone", name: "in milestone" },
      { kind: "Issue", field: "mentionedInIssues", target: "Issue", name: "mentioned in" },
      { kind: "Issue", field: "mentionedInPulls", target: "Pull request", name: "mentioned in" },
    ],
    containment: ["contains"],
    fields: {
      format: "node-link",
      id: "id",
      label: "name",
      assembly: null,
      position: null,
      edgeKind: "relation",
      edgeId: null,
      confidence: null,
      kind: "kind",
      cluster: null,
      clusterName: null,
      sourceLocation: null,
    },
    readings: {
      kinds: [
        { kind: "Release", roles: { body: "description", tag: "keep", url: "reference" } },
        { kind: "Pull request", roles: { label: "group", url: "reference", mergeCommit: "hide", commitsLoaded: "hide" } },
        { kind: "Person", roles: { url: "reference", avatarUrl: "hide" } },
        { kind: "Commit", roles: { url: "reference" } },
        { kind: "Repository", roles: { description: "description", url: "reference", fetchedAt: "hide" } },
        { kind: "Issue", roles: { label: "group", url: "reference" } },
        { kind: "Label", roles: { description: "description", url: "reference", color: "hide" } },
        { kind: "Milestone", roles: { description: "description", url: "reference", dueOn: "keep" } },
      ],
      relations: [],
    },
  },
  // The Blueprint of a small repository (`test/fixtures/github-bundle.json`) read with the
  // Mapping above, in summary (#193): kinds and relations only.
  summary: {
    kinds: [
      { name: "Commit" },
      { name: "Issue" },
      { name: "Label" },
      { name: "Milestone" },
      { name: "Person" },
      { name: "Pull request" },
      { name: "Release" },
      { name: "Repository" },
    ],
    relations: [
      {
        name: "assigned to",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Person" },
          { from: "Person", to: "Pull request" },
        ],
      },
      { name: "authored by", character: "unknown", pairs: [{ from: "Commit", to: "Person" }] },
      { name: "closes", character: "unknown", pairs: [{ from: "Issue", to: "Pull request" }] },
      {
        name: "commented on by",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Person" },
          { from: "Person", to: "Pull request" },
        ],
      },
      {
        name: "contains",
        character: "containment",
        parentEnd: "source",
        pairs: [
          { from: "Pull request", to: "Commit" },
          { from: "Release", to: "Issue" },
          { from: "Release", to: "Pull request" },
          { from: "Repository", to: "Release" },
        ],
      },
      { name: "follows", character: "unknown", pairs: [{ from: "Release", to: "Release" }] },
      {
        name: "in milestone",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Milestone" },
          { from: "Milestone", to: "Pull request" },
        ],
      },
      {
        name: "labelled",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Label" },
          { from: "Label", to: "Pull request" },
        ],
      },
      {
        name: "mentioned in",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Issue" },
          { from: "Issue", to: "Pull request" },
        ],
      },
      {
        name: "opened by",
        character: "unknown",
        pairs: [
          { from: "Issue", to: "Person" },
          { from: "Person", to: "Pull request" },
        ],
      },
    ],
  },
};
