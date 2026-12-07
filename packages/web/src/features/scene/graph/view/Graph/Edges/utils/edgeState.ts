import { EdgeState } from "../edgeConstants";

import { resolveLinkKey } from "@/entities/brain/lib/forceGraph";
import type { BrainLinkAttributes , GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { foldLinkFlags } from "@/features/scene/derivation/fold/foldLinkFlags";
import type { LinkObject } from "@/shared/types/graphData";

// Resolves edge visual state from brain's graph attributes. Priority order: hidden > active > hovered > previewed > dimmed > default,
// and on a path's route (#152) hidden > hovered > path > active > previewed > dimmed: the route stays whole under a selection
// (#231) and strong over a dimmed Scene, since it is the route the visitor asked for. `deriveEdgeVisualState` keeps the same order.
export const resolveEdgeState = (
  link: LinkObject,
  brain: GraphologyBrain
): EdgeState => {
  const graph = brain.graph;
  const edgeKey = resolveLinkKey(link);

  // A fold link is not in the brain: its state comes from its two hubs and its source links.
  if ((link as BrainLinkAttributes).fold === true) {
    const flags = foldLinkFlags(
      { id: edgeKey, source: String(link.source), target: String(link.target), edgeKeys: (link as BrainLinkAttributes).edgeKeys },
      graph,
      useHoverStore.getState().hoveredEdgeKeys
    );
    return flags.isHidden ? EdgeState.HIDDEN : edgeStateFromFlags(flags, false);
  }

  // TODO add new state for not in the graph
  if (!graph.hasEdge(edgeKey)) {
    return EdgeState.DEFAULT;
  }

  const edgeAttrs = graph.getEdgeAttributes(edgeKey) as BrainLinkAttributes;

  // Resolve endpoint node states to implicitly hide or dim the edge; projection dim/hide
  // lands in the endpoints' brain attrs, so this covers projection too with no store read.
  let sourceHidden = false;
  let targetHidden = false;
  let sourceDimmed = false;
  let targetDimmed = false;

  try {
    const [source, target] = graph.extremities(edgeKey);
    const sourceAttrs = graph.getNodeAttributes(source);
    const targetAttrs = graph.getNodeAttributes(target);
    sourceHidden = (sourceAttrs?.active as boolean | undefined) === false;
    targetHidden = (targetAttrs?.active as boolean | undefined) === false;
    sourceDimmed = sourceAttrs?.isDimmed === true;
    targetDimmed = targetAttrs?.isDimmed === true;
  } catch {
    // Extremities lookup could fail if graph topology is in transition
  }

  const isHidden = (edgeAttrs.active as boolean | undefined) === false || sourceHidden || targetHidden;
  if (isHidden) {
    return EdgeState.HIDDEN;
  }
  return edgeStateFromFlags(edgeAttrs, sourceDimmed || targetDimmed);
};

/** A shown link's state from its own flags, strongest first (the order above, after the hide). */
const edgeStateFromFlags = (
  edgeAttrs: Pick<BrainLinkAttributes, "isActive" | "isHovered" | "isPath" | "isPreviewed" | "isHighlighted" | "isDimmed">,
  endpointDimmed: boolean
): EdgeState => {
  if (edgeAttrs.isPath === true) {
    return edgeAttrs.isHovered === true ? EdgeState.HOVERED : EdgeState.PATH;
  }
  if (edgeAttrs.isActive === true) {
    return EdgeState.ACTIVE;
  }
  if (edgeAttrs.isHovered === true) {
    return EdgeState.HOVERED;
  }
  if (edgeAttrs.isPreviewed === true || edgeAttrs.isHighlighted === true) {
    return EdgeState.PREVIEWED;
  }
  if (edgeAttrs.isDimmed === true || endpointDimmed) {
    return EdgeState.DIMMED;
  }

  return EdgeState.DEFAULT;
};

/**
 * The state a link the projection took out last showed (#75), which its removal ghost fades from.
 * Read from the link's own last projected flags, not the brain: its end may be gone or hidden now,
 * which would read as hidden and leave nothing to fade.
 */
export const resolveDepartedEdgeState = (link: BrainLinkAttributes): EdgeState =>
  (link.active as boolean | undefined) === false ? EdgeState.HIDDEN : edgeStateFromFlags(link, false);
