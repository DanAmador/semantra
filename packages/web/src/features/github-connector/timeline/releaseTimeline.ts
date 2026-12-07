import type { GitHubBundle, GitHubBundleRelease } from "@semantra/core";

import { byQueryResult, filter } from "@/entities/query/model/derivedQuery";
import { normalizeHandle, resultIdForNamedQuery, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryBlock, QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

/**
 * The release Timeline (spec "Timeline"): one Block per release, oldest first, cumulative. Block k
 * shows the repository and everything that came with releases 1..k; a last Unreleased Block when a
 * pull request or an issue came after the newest.
 *
 * Pipeline queries only show or hide what is already in the Scene, so every Block enables the
 * Dataset's load query and one `hide` query of its own:
 * `releaseOrder > k` over the load's result. The repository carries no `releaseOrder`, which a
 * filter reads as "" (0), so no Block ever hides it.
 *
 * No Block names a Grouping (scene-chrome CR9): the import already set the live Group by, and a
 * Block that names none leaves it as it is. A Timeline an older build saved may still name its
 * line, which the Workspace migration keeps as a frozen copy.
 *
 * Built from the bundle, not the Scene, so it can be built the moment the Dataset is read.
 * Building again (Refresh, Load older) replaces the Timeline and its hide queries in place.
 */

/** The bundle's stand-in for pull requests merged, and issues opened, after the latest release. */
const UNRELEASED_RELEASE_ID = "release:unreleased";
const UNRELEASED_LABEL = "Unreleased";

export const releaseTimelineId = (datasetId: string): string => `github-releases:${datasetId}`;

const hideQueryPrefix = (datasetId: string): string => `github-release:${datasetId}:`;

/** The hide query Block k enables: everything released after release k. */
export const releaseHideQueryId = (datasetId: string, releaseOrder: number): string =>
  `${hideQueryPrefix(datasetId)}${releaseOrder}`;

/** The Dataset's load query, the one its eye in the drawer switches (as `showInScene.ts` finds it). */
const loadQueryOf = (queries: readonly NamedQuery[], datasetId: string): NamedQuery | undefined =>
  queries.find(
    (query) =>
      query.producer.kind === "remote" &&
      query.producer.plan.sourceId === datasetId &&
      query.producer.plan.operation.kind === "load" &&
      query.producer.plan.operation.within === undefined,
  );

const blockLabel = (release: GitHubBundleRelease): string => release.tag || release.name;

/** `release-v1-4-0`: handles take letters, digits, `_` and `-` only (the query grammar's `@handle`). */
const handleBase = (release: GitHubBundleRelease): string => {
  const word = blockLabel(release)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalizeHandle(`release-${word || release.releaseOrder}`);
};

/** A handle this query was given for `base` before (`base`, or `base2`, `base3` ...). */
const handleFor = (handle: string, base: string): boolean =>
  handle === base || (handle.startsWith(base) && /^\d+$/.test(handle.slice(base.length)));

/** Drop the Dataset's Timeline and every hide query it had. */
const removeTimeline = (datasetId: string): void => {
  const named = useNamedQueryStore.getState();
  for (const query of named.queries) {
    if (query.id.startsWith(hideQueryPrefix(datasetId))) named.removeByHandle(query.handle);
  }
  useSequenceStore.getState().replaceSequence(releaseTimelineId(datasetId), null);
};

/**
 * Build (or build again) the Dataset's release Timeline from its bundle and make it the active
 * Timeline, unpositioned: the Scene stays on the whole Dataset until the person picks a Block. A
 * bundle with no releases, or a Dataset with no load query, has no Timeline.
 */
export const buildReleaseTimeline = (datasetId: string, bundle: GitHubBundle): void => {
  const releases = bundle.releases
    .filter((release) => release.id !== UNRELEASED_RELEASE_ID)
    .sort((a, b) => a.releaseOrder - b.releaseOrder);
  const queries = useNamedQueryStore.getState().queries;
  const load = loadQueryOf(queries, datasetId);
  if (releases.length === 0 || !load) {
    removeTimeline(datasetId);
    return;
  }

  const prefix = hideQueryPrefix(datasetId);
  const taken = new Set(queries.filter((query) => !query.id.startsWith(prefix)).map((query) => query.handle));
  const wanted = new Set(releases.map((release) => releaseHideQueryId(datasetId, release.releaseOrder)));
  const loadResult = resultIdForNamedQuery(load);

  const hides: NamedQuery[] = releases.map((release) => {
    const id = releaseHideQueryId(datasetId, release.releaseOrder);
    const base = handleBase(release);
    const previous = queries.find((query) => query.id === id)?.handle;
    const handle = previous && handleFor(previous, base) && !taken.has(previous) ? previous : uniqueHandle(base, taken);
    taken.add(handle);
    return {
      id,
      handle,
      label: `Released after ${blockLabel(release)}`,
      origin: "user",
      enabled: false,
      action: "hide",
      target: "nodes",
      producer: {
        kind: "pipeline",
        source: byQueryResult(loadResult),
        effectors: [filter("releaseOrder", ">", String(release.releaseOrder))],
      },
    };
  });

  const named = useNamedQueryStore.getState();
  for (const query of queries) {
    if (query.id.startsWith(prefix) && !wanted.has(query.id)) named.removeByHandle(query.handle);
  }
  for (const hide of hides) useNamedQueryStore.getState().upsert(hide);

  const kept = [load.handle];
  const sequenceId = releaseTimelineId(datasetId);
  const blocks: QueryBlock[] = releases.map((release, index) => ({
    id: `${sequenceId}:${release.releaseOrder}`,
    label: blockLabel(release),
    enables: [...kept, hides[index]!.handle],
  }));
  if ([...bundle.pulls, ...(bundle.issues ?? [])].some((record) => record.release === UNRELEASED_RELEASE_ID)) {
    blocks.push({ id: `${sequenceId}:unreleased`, label: UNRELEASED_LABEL, enables: kept });
  }
  const repository = bundle.repository[0]?.name;
  const sequence: QuerySequence = {
    id: sequenceId,
    title: repository ? `Releases · ${repository}` : "Releases",
    blocks,
  };

  const sequences = useSequenceStore.getState();
  if (sequences.sequences.some((existing) => existing.id === sequenceId)) {
    sequences.replaceSequence(sequenceId, sequence);
    if (useSequenceStore.getState().activeSequenceId !== sequenceId) {
      useSequenceStore.getState().setActiveSequenceId(sequenceId);
    }
  } else {
    sequences.addSequence(sequence, { activate: true });
  }
};
