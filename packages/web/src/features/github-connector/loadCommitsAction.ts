import { toast } from "sonner";

import { fetchPullCommits } from "./bundle/fetchBundle";
import { GITHUB_COPY } from "./githubCopy";
import { isGithubDataset, readGithubBundle, replaceGithubBundle } from "./githubDataset";
import { toastGithubProblem } from "./githubProblem";
import { withGithubAccess } from "./githubSession";
import { buildReleaseTimeline } from "./timeline/releaseTimeline";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import type { NodeContextAction } from "@/entities/query/model/connector";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";

/** Pull requests whose commits are being fetched now, by scene id: asked once until it lands. */
const loading = new Set<string>();

/**
 * The GitHub Dataset and the pull request a Scene node stands for, when it is one: the node's
 * Dataset is a GitHub one and its raw id (the id in the bundle) is one of the bundle's pull requests.
 * Matched in the bundle, not by kind name, so a kind renamed by a correction still finds it.
 */
const pullOf = (sceneId: string, datasetId: unknown) => {
  if (typeof datasetId !== "string" || !isGithubDataset(datasetId)) return null;
  const parsed = parseImportedSceneId(sceneId);
  if (!parsed || parsed.datasetId !== datasetId) return null;
  const bundle = readGithubBundle(datasetId);
  const pull = bundle?.pulls.find((candidate) => candidate.id === parsed.rawId);
  return bundle && pull ? { datasetId, bundle, pull } : null;
};

/**
 * "Load commits" on a GitHub pull request whose commits are not in the Scene yet: fetches them and
 * their authors into the bundle, reads the Dataset again in place, and draws its release Timeline
 * again (the people's first releases can change). Once loaded, the menu no longer offers it.
 */
export const loadCommitsAction: NodeContextAction = {
  id: "github-load-commits",
  label: GITHUB_COPY.loadCommits,
  appliesTo: (node: BrainNodeAttributes) => {
    if (loading.has(node.id)) return false;
    const found = pullOf(node.id, node.properties?.[IMPORTED_DATASET_PROPERTY]);
    return found !== null && !found.pull.commitsLoaded;
  },
  run: ({ nodeId }) => {
    const parsed = parseImportedSceneId(nodeId);
    const found = parsed ? pullOf(nodeId, parsed.datasetId) : null;
    if (!found || loading.has(nodeId)) return;
    const { datasetId, bundle, pull } = found;
    const repo = bundle.repository[0]?.name ?? "";
    loading.add(nodeId);
    const progress = toast.loading(fillMessage(GITHUB_COPY.fetchingCommits, { number: pull.number }));
    void (async () => {
      try {
        const next = await withGithubAccess(({ gh }) => fetchPullCommits(gh, bundle, pull.id));
        await replaceGithubBundle(datasetId, next);
        buildReleaseTimeline(datasetId, next);
        toast.success(fillMessage(GITHUB_COPY.commitsLoaded, { number: pull.number }), { id: progress });
      } catch (error) {
        toast.dismiss(progress);
        toastGithubProblem(error, repo);
      } finally {
        loading.delete(nodeId);
      }
    })();
  },
};
