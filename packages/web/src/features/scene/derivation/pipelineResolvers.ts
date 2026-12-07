import { getAttrVersion } from "./graphAttributeVersionTracker";
import { pipelineCache } from "./pipelineCache";
import { getCacheKey } from "./pipelineCacheKey";
import {
  applyEffectors,
  getFilterAttrs,
  resolveSource,
  type ResolvedTargets,
} from "./pipelineResolver";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { groupingDeps } from "@/entities/query/model/collectQueryRefs";
import { pathStopSources, type Effector, type Source } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore"; // eslint-disable-line import/order -- import/order misgroups this file's mixed ./ + @/ layout; the rule both requires and forbids the group separator here, so it can't be satisfied per-file.

export type { ResolvedTargets };
export { resolveSource, applyEffectors };
export { clearPipelineCache } from "./pipelineCache";
export { registerArrayCacheKey } from "./pipelineCacheKey";

import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { groupingLineMembership } from "@/features/scene/derivation/groupings/groupMembers";

let queryResultsVersion = 0;

useSemanticQueryResultStore.subscribe(() => {
  queryResultsVersion++;
});
useNamedQueryStore.subscribe(() => {
  queryResultsVersion++;
});
queryResultRegistry.subscribe(() => {
  queryResultsVersion++;
});

/** Does this expression reference a `byQueryResult` atom anywhere? */
const sourceHasResultDep = (source: Source | undefined): boolean => {
  if (!source) return false;
  switch (source.kind) {
    case "byQueryResult":
      return true;
    case "not":
      return sourceHasResultDep(source.source);
    case "and":
    case "or":
      return source.sources.some(sourceHasResultDep);
    case "edgePattern":
      return sourceHasResultDep(source.from) || sourceHasResultDep(source.to);
    case "path":
      return pathStopSources(source).some(sourceHasResultDep);
    // A Group's members follow its Grouping line, which a query store change may edit or delete.
    case "inGroup":
      return true;
    case "derive":
      return (
        sourceHasResultDep(source.source) ||
        source.effectors.some(effectorHasResultDep)
      );
    default:
      return false;
  }
};

const effectorHasResultDep = (effector: Effector): boolean => {
  switch (effector.kind) {
    case "not":
    case "and":
    case "or":
      return sourceHasResultDep(effector.source);
    default:
      return false;
  }
};

const hasResultDependency = (source: Source, effectors: Effector[]): boolean =>
  sourceHasResultDep(source) || effectors.some(effectorHasResultDep);

const groupingMemberships = (brain: GraphologyBrain, ids: ReadonlySet<string>): Map<string, unknown> | undefined => {
  if (ids.size === 0) return undefined;
  const memberships = new Map<string, unknown>();
  for (const id of ids) memberships.set(id, groupingLineMembership(brain, id));
  return memberships;
};

const sameGroupings = (brain: GraphologyBrain, cached: ReadonlyMap<string, unknown> | undefined): boolean => {
  if (!cached) return true;
  for (const [id, membership] of cached) {
    if (groupingLineMembership(brain, id) !== membership) return false;
  }
  return true;
};

export const evaluatePipelineCached = (
  brain: GraphologyBrain,
  source: Source,
  effectors: Effector[]
): ResolvedTargets => {
  const key = getCacheKey(source, effectors);
  const cached = pipelineCache.get(key);

  const readAttrs = getFilterAttrs(source, effectors);
  let attrsValid = true;
  if (cached) {
    for (const attr of readAttrs) {
      const cachedVer = cached.attrVersions[attr] ?? 0;
      const currentVer = getAttrVersion(brain, attr);
      if (cachedVer !== currentVer) {
        attrsValid = false;
        break;
      }
    }
  }

  if (
    cached &&
    cached.brainVersion === brain.topologyVersion &&
    attrsValid &&
    // Result-store changes only matter to pipelines that read a result.
    (!cached.hasResultDeps || cached.queryResultsVersion === queryResultsVersion) &&
    sameGroupings(brain, cached.groupings)
  ) {
    return cached.result;
  }

  const base = resolveSource(brain, source);
  const result = applyEffectors(brain, base, effectors);

  const attrVersions: Record<string, number> = {};
  for (const attr of readAttrs) {
    attrVersions[attr] = getAttrVersion(brain, attr);
  }

  const groupings = groupingMemberships(brain, groupingDeps(source, effectors));
  pipelineCache.set(key, {
    result,
    brainVersion: brain.topologyVersion,
    queryResultsVersion,
    hasResultDeps: hasResultDependency(source, effectors),
    attrVersions,
    ...(groupings ? { groupings } : {}),
  });

  return result;
};
