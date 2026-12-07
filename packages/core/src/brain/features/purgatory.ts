import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore, GraphEventHandler } from "../core/types";
import type { BrainFeatureDeps } from "../featureDeps";

export interface PurgatoryLink<L extends SemanticLinkAttributes> {
  link: L;
  index: number;
}

export interface PurgatoryFeatureAPI<L extends SemanticLinkAttributes> {
  enqueuePurgatory: (link: L) => void;
  processEdgePurgatory: () => Promise<void>;
}

export function purgatoryFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(
  core: BrainCore<N, L>,
  deps?: BrainFeatureDeps<N, L>
): PurgatoryFeatureAPI<L> {
  const edgePurgatory: Array<PurgatoryLink<L>> = [];

  const resolveEndpoint = async (ref: string): Promise<string | null> => {
    if (core.graph.hasNode(ref)) return ref;

    let found: string | null = null;
    core.graph.forEachNode((nodeId, attributes) => {
      if (found) return;
      if (attributes.label === ref) {
        found = nodeId;
      }
    });
    if (found) return found;

    const searchNodes = deps?.searchNodes;

    if (typeof searchNodes === "function") {
      const results = searchNodes(ref, 1);
      if (results.length > 0) {
        const best = results[0];
        const score = best.score ?? 0;
        if (score <= 12 || best.label?.toLowerCase() === ref.toLowerCase()) {
          return best.id;
        }
      }
    }

    return null;
  };

  const processEdgePurgatory = async () => {
    if (edgePurgatory.length === 0) return;

    const remaining: Array<PurgatoryLink<L>> = [];

    for (const { link, index } of edgePurgatory) {
      const sourceId = await resolveEndpoint(String(link.source));
      const targetId = await resolveEndpoint(String(link.target));

      if (!sourceId || !targetId) {
        remaining.push({ link, index });
        continue;
      }

      const edgeKey = link.id ?? String(index);
      const nextAttributes = {
        ...link,
        source: sourceId,
        target: targetId,
        active: isEntityActive(link),
        id: edgeKey,
      } as L;

      // upsertEdge, not addEdge: endpoints are resolved by now but addEdge would still throw on a duplicate key.
      core.mutate.upsertEdge(edgeKey, sourceId, targetId, nextAttributes);
    }

    edgePurgatory.splice(0, edgePurgatory.length, ...remaining);
  };

  const onNodeAdded: GraphEventHandler<N, L, "nodeAdded"> = () => {
    void processEdgePurgatory();
  };

  // Scene reset: drain the pending-edge queue so links that never resolved in
  // scene A cannot resurrect against scene B's nodes on the next ingest.
  const onCleared: GraphEventHandler<N, L, "cleared"> = () => {
    edgePurgatory.length = 0;
  };

  core.on("nodeAdded", onNodeAdded);
  core.on("cleared", onCleared);
  core.registerFeatureCleanup(() => {
    core.off("nodeAdded", onNodeAdded);
    core.off("cleared", onCleared);
  });

  return {
    enqueuePurgatory: (link) => {
      edgePurgatory.push({ link, index: edgePurgatory.length });
    },
    processEdgePurgatory,
  };
}
