import type { MutableRefObject } from "react";
import type { Vector3Like } from "three";

import type { BrainNodeAttributes, BrainLinkAttributes, GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  getNodeId,
  resolveAndFilterLinks,
  type ForceLink,
  type ForceNode,
  type ForceRuntimeLink,
} from "@/features/scene/graph/simulation/domain/pipelineUtils";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  buildClusterLayout,
  getClusterMetaParamsFromSpecs,
} from "@/features/scene/graph/simulation/lib/clusterLayout";
import {
  datasetHasPlaces,
  datasetPlacedTargets,
  datasetPlacesVersion,
} from "@/features/scene/graph/simulation/lib/datasetPlaces";
import { HEIGHT_BY_CONTRIBUTION, heightLayoutFor, heightLinkHolding, withHeight } from "@/features/scene/graph/simulation/lib/heightBy";
import {
  clusterKeysFor,
  currentArrangeLayout,
  forceArrangeContribution,
  treeHierarchyConfigFor,
} from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  clusterCohesionContribution,
  cohesionScale,
  currentClusterGrouping,
  groupedClusterTargets,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import {
  buildTreeFrameLayout,
  createTreeFrameLayoutCache,
  getTreeLayoutMetaFromSpecs,
  type TreeFrameLayout,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import {
  containmentRelationsOf,
  groupLinkHolding,
  treeLinkHolding,
  type LinkHolding,
} from "@/features/scene/graph/simulation/lib/linkWeights";
import type {
  SimulationNode,
  SimulationStoreState,
} from "@/features/scene/graph/simulation/state";
import type { SimulationConfigState } from "@/shared/store";
import type { GraphProjection } from "@/shared/types/graphData";

type SimulationRuntimeState = SimulationStoreState;
type SimulationInstance = NonNullable<SimulationRuntimeState["simulation"]>;
type BrainInstance = GraphologyBrain;

export interface CollectedForceFrameInputs {
  currentEnabled: boolean;
  currentMode: string;
  currentDragActive: boolean;
  currentSinkDragActive: boolean;
  simulationWarmRequestCount: number;
  baseSpecsFromStore: ForceSpec[];
  overlayContributions: ForcePipelineContribution[];
  suppressDefaultPipeline: boolean;
  resolvedLinks: ForceRuntimeLink[];
  /**
   * Per-node x/y/z targets: the tree's in Tree mode, each node's own place in Real places mode,
   * else the cluster layout's.
   */
  clusterNodePositions: Map<string, Vector3Like>;
  /** Tree mode's hierarchy and layout, else null. */
  treeLayout: TreeFrameLayout | null;
  /** Changes whenever the tree or the real places are rebuilt, the Grouping the Cluster or Force
   *  preset pulls by changes, or the default category Cluster sorts by without one does (empty
   *  otherwise); folded into the runtime signature so the worker's x/y/z forces pick up the new
   *  targets. */
  clusterTargetsSignature: string;
  /**
   * Which links hold the layout and which only lean on it (#116): Tree mode's tree and
   * containment links, or the links inside one Group when Cluster or Force lays out by a
   * Grouping. Null when every link pulls alike (every other case, as before).
   */
  linkHolding: LinkHolding | null;
  setLastAppliedForceSpecs: (specs: ForceSpec[]) => void;
}

/** Tree mode's hierarchy + layout, rebuilt only when the scene's topology changes. */
const treeFrameLayoutCache = createTreeFrameLayoutCache();
let currentTreeFrameLayout: TreeFrameLayout | null = null;

/**
 * The tree the x/y/z forces currently pull toward, or null outside Tree mode. Each subtree stays
 * inside its sphere (`layout.centreOf`, `layout.subtreeRadius`); the spheres of the root's own
 * children can overlap (`layoutTree.ts`), so they are not shells to draw as they are.
 * A paused simulation keeps the last tree.
 */
export const getCurrentTreeFrameLayout = (): TreeFrameLayout | null => currentTreeFrameLayout;


/** A number per Grouping membership map: each topology change makes a new map, so new weights. */
const membershipIds = new WeakMap<object, number>();
let lastMembershipId = 0;
const membershipIdOf = (membership: object): number => {
  let id = membershipIds.get(membership);
  if (id === undefined) {
    lastMembershipId += 1;
    id = lastMembershipId;
    membershipIds.set(membership, id);
  }
  return id;
};

const FORCE_PRESET = BUILT_IN_PRESETS.find((preset) => preset.id === "force")!;

/** The brains Real places last laid out like Force, for want of a place (#185). */
const placedFellBack = new WeakSet<object>();

export const collectForceFrameInputs = ({
  sim,
  projectionRef,
  brain,
  runtime,
  config,
}: {
  sim: SimulationInstance;
  projectionRef: MutableRefObject<
    GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
  >;
  brain: BrainInstance;
  runtime: SimulationRuntimeState;
  config: SimulationConfigState;
}): CollectedForceFrameInputs | null => {
  const {
    enabled: currentEnabled,
    layoutMode,
    nodeLookup,
    setLastAppliedForceSpecs,
  } = runtime;
  const {
    isDragActive: currentDragActive,
    isGravitySinkDragActive: currentSinkDragActive,
  } = config;
  // Real places with nothing to place (no node in the Dataset has a place) is laid out like
  // Force, with Force's forces: its own x/y/z would pull every node onto the origin, with charge,
  // links and collide off to part them (#185).
  const nothingToPlace = layoutMode === "placed" && !datasetHasPlaces(brain);
  // The fallback holds the nodes a drag lets go of, as Force does (`holdsReleasedNodes`). A place
  // arriving makes Real places take over: a new layout, which those nodes rejoin (#109), or they
  // would sit where they were dropped instead of springing to their places. Leaving Real places
  // is a preset switch, which lets go of them itself.
  if (nothingToPlace) placedFellBack.add(brain);
  else if (placedFellBack.delete(brain) && layoutMode === "placed") config.releaseHeldNodes();
  const currentMode = nothingToPlace ? "force" : layoutMode;
  const baseSpecsFromStore = nothingToPlace
    ? resolvePresetForceSpecs(FORCE_PRESET, config.forceSpecs, config.dimensionality)
    : config.forceSpecs;
  const simulationWarmRequestCount = config.simulationWarmRequests.size;
  const overlayContributions = config.getActiveForceOverlayContributions();
  const suppressDefaultPipeline = overlayContributions.some(
    (overlay) => overlay.suppressDefaultPipeline === true,
  );

  if (!currentEnabled) {
    return {
      currentEnabled,
      currentMode,
      currentDragActive,
      currentSinkDragActive,
      simulationWarmRequestCount,
      baseSpecsFromStore,
      overlayContributions,
      suppressDefaultPipeline,
      resolvedLinks: [],
      clusterNodePositions: new Map(),
      treeLayout: null,
      clusterTargetsSignature: "",
      linkHolding: null,
      setLastAppliedForceSpecs,
    };
  }

  const graphProjection = projectionRef.current;
  const nodes = graphProjection.nodes as ForceNode[];
  const links = graphProjection.links as ForceLink[];
  const validNodeIds = new Set<string>();
  nodes.forEach((node) => {
    const nodeId = getNodeId(node);
    validNodeIds.add(nodeId);
  });

  const simulationNodeIds = new Set(
    (sim.nodes() as unknown as SimulationNode[]).map((node) => String(node.id)),
  );
  const resolvedLinks = resolveAndFilterLinks({
    links,
    nodeLookup,
    collapsedNodes: new Set(),
    validNodeIds,
    simulationNodeIds,
  });
  // Tree, Force and Real places arrange by the Arrange Grouping when one holds the switch (#124):
  // the tree's hierarchy comes from its keys, Force pulls softly toward its packed Group anchors
  // (controller ruling), Real places toward each Group's centre. Cluster packs the Groups of the
  // Arrange line, else the Outline one (`clusterGrouping.ts`, #116), below.
  const arrange =
    currentMode === "tree" || currentMode === "force" || currentMode === "placed"
      ? currentArrangeLayout(brain)
      : null;
  const forceArrange = currentMode === "force" && arrange !== null;
  const arrangeSpacing = forceArrange ? getTreeLayoutMetaFromSpecs(baseSpecsFromStore).minEdge : 0;
  // Tree mode swaps the cluster layout's targets for the tree's, through the same channel.
  const treeMeta = currentMode === "tree" ? getTreeLayoutMetaFromSpecs(baseSpecsFromStore) : null;
  const treeTopologyKey = treeMeta
    ? `${graphProjection.structureVersion}:${graphProjection.topologyVersion}:${nodes.length}:${links.length}|${arrange?.key ?? ""}`
    : "";
  const treeLayout = treeMeta
    ? treeFrameLayoutCache.get(
        graphProjection,
        treeTopologyKey,
        treeMeta,
        () =>
          buildTreeFrameLayout({
            nodes: graphProjection.nodes,
            links: graphProjection.links,
            meta: treeMeta,
            config: treeHierarchyConfigFor(arrange, brain),
          }),
      )
    : null;
  currentTreeFrameLayout = treeLayout;
  // Real places mode pulls each node back to the place its Dataset gives it, through the same
  // channel; an Arrange Grouping adds a pull toward each node's Group centre. Read from the whole
  // Dataset, hidden nodes too, so a folded assembly sits at its parts' centre.
  const placed = currentMode === "placed" ? datasetPlacedTargets(brain, arrange ?? null) : null;
  // The worker re-reads the targets when the shown nodes or the Dataset's topology change.
  // The layout lands off the main thread: its version re-sends the targets when it does.
  const placedKey = placed
    ? `${graphProjection.structureVersion}:${nodes.length}:${brain.topologyVersion}:${datasetPlacesVersion()}|${arrange?.key ?? ""}`
    : "";
  // Cluster packs the Groups the territories draw (#116): the Arrange Grouping's, else the
  // Outline one's, each Group filling its own disc. With neither, the cluster layout's targets:
  // the Scene's default category (#119).
  const clusterGrouping = currentMode === "cluster" ? currentClusterGrouping(brain) : null;
  const clusterSpacing = clusterGrouping ? getTreeLayoutMetaFromSpecs(baseSpecsFromStore).minEdge : 0;
  const grouped = clusterGrouping ? groupedClusterTargets(clusterGrouping, brain, clusterSpacing) : null;
  const clusterKeys = treeLayout || placed || forceArrange || grouped ? null : clusterKeysFor(brain);
  const clusterNodePositions =
    treeLayout?.layout.targets ??
    placed ??
    (forceArrange ? arrange.anchorsFor(arrangeSpacing) : null) ??
    grouped?.targets ??
    buildClusterLayout({
      nodes,
      getNodeId,
      getKind: (node) => clusterKeys?.keyOf(getNodeId(node)) ?? null,
      meta: getClusterMetaParamsFromSpecs(baseSpecsFromStore),
    }).positionsByNodeId;

  // Per-link pull (#116): Tree mode's tree and containment links hold the tree at its own
  // lengths; a layout by Groups holds the links inside a Group. The rest lean as cross-links.
  const groupedBy = clusterGrouping ?? (forceArrange ? arrange : null);
  const frame = config.projectionFrame;
  const planeNormal = frame ? planeNormalFromQuaternion(frame.quaternion) : null;
  const frameKey = frame ? frame.quaternion.join(",") : "3d";
  // The relations the Blueprint (or Graphify's names, for live data) calls containment; a
  // correction that changes one rebuilds Tree mode's link rule.
  const containment = treeLayout ? containmentRelationsOf(groupingVocabularyFor(brain).relations) : null;
  const linkHolding: LinkHolding | null =
    treeLayout && treeMeta && containment
      ? treeLinkHolding({
          key: `tree:${treeTopologyKey}|${treeMeta.nodeRadius}|${treeMeta.minEdge}|${[...containment].sort().join(",")}|${frameKey}`,
          parentOf: treeLayout.hierarchy.parentOf,
          targets: treeLayout.layout.targets,
          containment,
          minRest: treeMeta.minEdge,
          planeNormal,
        })
      : groupedBy
        ? groupLinkHolding({
            key: `groups:${groupedBy.key}|${membershipIdOf(groupedBy.membership)}|${
              grouped ? `c${grouped.version}` : `a${arrangeSpacing}`
            }|${frameKey}`,
            groupOf: groupedBy.innerGroupOf,
            targets: clusterNodePositions,
            minRest: getTreeLayoutMetaFromSpecs(baseSpecsFromStore).minEdge,
            planeNormal,
          })
        : null;

  // Height by (semantra/obsidian-demo/145): a strong y pull to each node's band or value, over any
  // preset. The targets keep the layout's own x and z, so its other forces stay as they are.
  const height = config.heightBy ? heightLayoutFor(brain, config.heightBy) : null;

  // The group cohesion knob (#116) scales how hard Cluster, and Force with a Grouping arranging,
  // pull toward their Groups. Its default leaves both as tuned.
  const cohesion = cohesionScale(config.groupCohesion01);
  const dimensionality = config.dimensionality === 2 ? 2 : 3;
  const clusterPull =
    currentMode === "cluster"
      ? clusterCohesionContribution({
          specs: baseSpecsFromStore,
          scale: cohesion,
          grouped: grouped !== null,
          dimensionality,
        })
      : null;

  return {
    currentEnabled,
    currentMode,
    currentDragActive,
    currentSinkDragActive,
    simulationWarmRequestCount,
    baseSpecsFromStore,
    // Force with an Arrange Grouping switches the cluster-target pull on over the preset's own
    // specs; switching Arrange off drops it, and Force is plain Force again. Cluster's own pull is
    // rescaled by the cohesion knob, and its z softened when it packs a Grouping's Groups.
    // Height by's y pull goes last, so it wins over the preset's and the cohesion knob's y.
    overlayContributions: [
      ...overlayContributions,
      ...(forceArrange ? [forceArrangeContribution(dimensionality, cohesion)] : clusterPull ? [clusterPull] : []),
      ...(height ? [HEIGHT_BY_CONTRIBUTION] : []),
    ],
    suppressDefaultPipeline,
    resolvedLinks,
    clusterNodePositions: height ? withHeight(clusterNodePositions, height.yOf) : clusterNodePositions,
    treeLayout,
    clusterTargetsSignature:
      (treeMeta
        ? `tree:${treeTopologyKey}|${treeMeta.nodeRadius}|${treeMeta.minEdge}`
        : placed
          ? `placed:${placedKey}`
          : grouped && clusterGrouping
            ? `cluster:${clusterGrouping.key}|${clusterSpacing}|${grouped.version}`
            : arrange
              ? `${currentMode}:${arrange.key}${forceArrange ? `|${arrangeSpacing}` : ""}`
              : currentMode === "cluster" && clusterKeys
                ? `cluster:${clusterKeys.key}`
                : "") + (height ? `|height:${height.key}` : ""),
    // By role, links between bands only lean, so a hub's links do not drag it out of its band.
    linkHolding:
      linkHolding ?? (height ? heightLinkHolding(height, getTreeLayoutMetaFromSpecs(baseSpecsFromStore).minEdge) : null),
    setLastAppliedForceSpecs,
  };
};
