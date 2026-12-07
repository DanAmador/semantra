import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  ForceGraphPayload,
} from "@/entities/brain/model/graphologyBrain";
import type { LinkObject, NodeObject } from "@/shared/types/graphData";


export const createEmptyGraphProjection = (): ForceGraphPayload => ({
  nodes: [],
  links: [],
  structureVersion: 0,
  topologyVersion: 0,
});

export const resolveEndpointId = (
  endpoint:
    | string
    | number
    | NodeObject
    | BrainNodeAttributes
    | undefined
): string | undefined => {
  if (endpoint === undefined || endpoint === null) {
    return undefined;
  }

  if (typeof endpoint === "object") {
    const candidate = endpoint as { id?: string | number };
    if (candidate.id !== undefined) {
      return String(candidate.id);
    }
  }

  return String(endpoint);
};

export const resolveLinkKey = (
  link: LinkObject
) => {
  const typedLink = link as BrainLinkAttributes;
  const key = typedLink.id;
  if (!key) {
    throw new Error("Link is missing canonical id.");
  }
  return key;
};

interface DirectionalBucket {
  canonicalSource: string;
  canonicalTarget: string;
  typeKey: string;
  forward: BrainLinkAttributes[];
  reverse: BrainLinkAttributes[];
}



const getLinkId = (
  link: BrainLinkAttributes
): string => {
  const key = link.id;
  if (!key) {
    throw new Error("Link is missing canonical id.");
  }
  return key;
};

const cloneLinkWithKeys = (link: BrainLinkAttributes) => {
  const keys = link.renderedEdgeKeys?.length
    ? [...link.renderedEdgeKeys]
    : [getLinkId(link)];
  return {
    ...link,
    renderedEdgeKeys: keys,
  } as BrainLinkAttributes;
};

const createMergedLink = (
  forward: BrainLinkAttributes,
  reverse: BrainLinkAttributes,
  canonicalSource: string,
  canonicalTarget: string
) => {
  const forwardClone = cloneLinkWithKeys(forward);
  const reverseClone = cloneLinkWithKeys(reverse);
  const mergedEdgeKeys = Array.from(
    new Set([
      ...(forwardClone.renderedEdgeKeys ?? []),
      ...(reverseClone.renderedEdgeKeys ?? []),
    ])
  );
  const mergedKey = `merged:${mergedEdgeKeys.slice().sort().join("|")}`;

  return {
    ...forwardClone,
    source: canonicalSource,
    target: canonicalTarget,
    bidirectional: true,
    renderedEdgeKeys: mergedEdgeKeys,
    id: mergedKey,
  } as BrainLinkAttributes;
};

export const prepareDirectionalLinks = (
  links: BrainLinkAttributes[]
): BrainLinkAttributes[] => {
  if (links.length === 0) {
    return [];
  }

  const buckets = new Map<string, DirectionalBucket>();
  const unmatched = new Map<string, BrainLinkAttributes>();
  const mergedLookup = new Map<string, BrainLinkAttributes>();

  for (let i = 0; i < links.length; i++) {
    const link = links[i];
    const sourceId = resolveEndpointId(link.source);
    const targetId = resolveEndpointId(link.target);
    const typeKey = link.type;

    if (!sourceId || !targetId || sourceId === targetId || !typeKey) {
      unmatched.set(getLinkId(link), cloneLinkWithKeys(link));
      continue;
    }

    const [canonicalSource, canonicalTarget] =
      sourceId < targetId ? [sourceId, targetId] : [targetId, sourceId];
    const bucketKey = `${typeKey}::${canonicalSource}::${canonicalTarget}`;
    let bucket = buckets.get(bucketKey);
    
    if (!bucket) {
      bucket = {
        canonicalSource,
        canonicalTarget,
        typeKey,
        forward: [],
        reverse: [],
      };
      buckets.set(bucketKey, bucket);
    }

    if (sourceId === canonicalSource) {
      bucket.forward.push(link);
    } else {
      bucket.reverse.push(link);
    }
  }

  buckets.forEach((bucket) => {
    const pairCount = Math.min(bucket.forward.length, bucket.reverse.length);
    for (let i = 0; i < pairCount; i += 1) {
      const forwardLink = bucket.forward[i];
      const reverseLink = bucket.reverse[i];
      const merged = createMergedLink(
        forwardLink,
        reverseLink,
        bucket.canonicalSource,
        bucket.canonicalTarget
      );
      mergedLookup.set(getLinkId(forwardLink), merged);
      mergedLookup.set(getLinkId(reverseLink), merged);
    }

    for (let i = pairCount; i < bucket.forward.length; i += 1) {
      const link = bucket.forward[i];
      unmatched.set(getLinkId(link), cloneLinkWithKeys(link));
    }

    for (let i = pairCount; i < bucket.reverse.length; i += 1) {
      const link = bucket.reverse[i];
      unmatched.set(getLinkId(link), cloneLinkWithKeys(link));
    }
  });

  const finalLinks: BrainLinkAttributes[] = [];
  const insertedMerged = new Set<string>();

  for (let i = 0; i < links.length; i++) {
    const link = links[i];
    const edgeKey = getLinkId(link);
    const merged = mergedLookup.get(edgeKey);
    
    if (merged) {
      const mergedKey = merged.id;
      if (mergedKey && !insertedMerged.has(mergedKey)) {
        insertedMerged.add(mergedKey);
        finalLinks.push(merged);
      }
      continue;
    }

    const clone = unmatched.get(edgeKey);
    if (clone) {
      finalLinks.push(clone);
    }
  }

  return finalLinks;
};
