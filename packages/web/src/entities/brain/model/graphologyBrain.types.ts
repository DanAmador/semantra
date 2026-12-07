import type {
  GraphInputPayload,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
  NodeSearchResult as SemanticNodeSearchResult,
  NodeInput,
  LinkInput,
} from "@semantra/core";

import type { GraphProjection, LinkObject, NodeObject } from "@/shared/types/graphData";

interface SharedRenderAttributes {
  isHovered?: boolean;
  isActive?: boolean;
  isDimmed?: boolean;

}

interface NodeRenderAttributes extends SharedRenderAttributes {
  edgeCount?: number;
  frozenVisualEdgeCount?: number;
  // Centrality-driven visual salience in [0, 1]; topology-derived render appearance, not a query attribute.
  salience?: number;
  isCollapsed?: boolean;
  collapsePayload?: {
    parentId: string;
    nodeIds: string[];
    edgeKeys: string[];
    collapseQueryId: string;
    expandQueryId: string;
    frozenVisualEdgeCount?: number;
    /** Folded by a connector's `NodeFold` (067): one `members` hide, no per-node stamps. */
    fold?: true;
  };
  collapseParentId?: string;
  isHighlighted?: boolean;
  isPreviewed?: boolean;
  isPinned?: boolean;
  /** A stop of a path Query that highlights (#236), drawn with a ring. */
  isPathStop?: boolean;
  /**
   * The fold marks (ticket semantra/supernodes/040), derived appearance that `useDerivationSync`
   * writes and clears; paint keys, so a press moves no topology cache. The hub of a folded Group
   * carries its size, Group and rung; every other member names the hub it hides behind.
   */
  foldedInto?: string;
  /** Members a folded Group holds, the hub included: the hub is drawn bigger by it. */
  foldMemberCount?: number;
  foldGroupId?: string;
  foldRung?: number;
}

export interface BrainNodeAttributes
  extends SemanticNodeAttributes,
  NodeRenderAttributes {
  id: string;
  sourceId?: string;
}

interface EdgeRenderAttributes extends SharedRenderAttributes {
  isHighlighted?: boolean;
  isPreviewed?: boolean;
  /** On a path Query's route (#152). */
  isPath?: boolean;
  collapseParentId?: string;
  /**
   * A fold link (ticket semantra/supernodes/040): one link between two shown nodes standing for
   * `count` source links. It lives only in the projection (`projection/foldOverlay.ts`), never in
   * the brain, so a reader of the brain never sees one.
   */
  fold?: boolean;
  count?: number;
  /** Source links along `source` to `target`, and against it. */
  forward?: number;
  reverse?: number;
  bidirectional?: boolean;
  /** Relation to count. */
  types?: Record<string, number>;
  /** The brain edges merged. */
  edgeKeys?: string[];
}

export interface BrainLinkAttributes
  extends SemanticLinkAttributes,
  EdgeRenderAttributes {
  renderedEdgeKeys?: string[];
  id: string;
  source: string;
  target: string;
  sourceId?: string;
}

export type RawGraphPayload = GraphInputPayload<NodeInput, LinkInput>;

export type ForceGraphPayload = GraphProjection<
  BrainNodeAttributes,
  BrainLinkAttributes
>;

export type NodeSearchResult = Omit<
  SemanticNodeSearchResult,
  "attributes"
> & {
  attributes: BrainNodeAttributes;
};


// Brain-specific parameterizations of the generic graph node/link shapes.
export type SimulationNode = NodeObject<BrainNodeAttributes>;
export type SimulationLink = LinkObject<BrainNodeAttributes, BrainLinkAttributes>;
