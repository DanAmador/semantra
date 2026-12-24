import {
  ChevronsDownUp,
  ChevronsUpDown,
  Compass,
  ExternalLink,
  EyeOff,
  ListMinus,
  ListPlus,
  Network,
  Pin,
  PinOff,
  Route,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useMemo, type MouseEvent } from "react";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import {
  connectorForNode,
  isConnectorNodeExpansionLoaded,
} from "@/entities/query/lib/connectorRuntime";
import { openLinkAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { nodeActionLabel, nodeExpandLabel } from "@/entities/query/model/connector";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import { commitPathPlan } from "@/features/interaction/handlers/shared/commitPathPlan";
import { exploreNode } from "@/features/interaction/handlers/shared/exploreNode";
import {
  analyzeGraphCleanup,
  collapseBranch,
  expandCleanupAt,
  selectCollapsedCleanupAnchors,
} from "@/features/interaction/lib/cleanupGraph";
import {
  collapseNode,
  collapsibleLeafCount,
  expandNode,
  isNodeCollapsed,
  isNodeFolded,
  toggleNodeCollapse,
} from "@/features/interaction/lib/collapseNode";
import { expandNodesBatched } from "@/features/interaction/lib/expandNodes";
import { hideSelectedNodes } from "@/features/interaction/lib/hideSelection";
import {
  canMakePath,
  createPathFromParts,
  currentSelectionParts,
  pathName,
} from "@/features/interaction/lib/pathFromSelection";
import { resolvePathPlan } from "@/features/interaction/lib/pathResolution";
import { areNodesPinned, pinNodes, unpinNodes } from "@/features/interaction/lib/pinNodes";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";
import { useGraphRevision } from "@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails";
import { getHost } from "@/shared/host/currentHost";

/**
 * One action of a node, as the right-click menu and the Inspector's header both list it (quiet-scene
 * 134). An action that cannot run on this node is not in the list at all, never greyed.
 */
export interface NodeAction {
  id: string;
  /** Its words, the same in the menu and in the Inspector. */
  label: string;
  icon: LucideIcon;
  /** Its key, from the shortcut table, so the two never drift. */
  shortcut?: string;
  /** The pointer gesture that does the same ("⇧ Click"): shown like a key, but not a key shortcut. */
  hint?: string;
  /** Hover text beyond the label. */
  title?: string;
  /** The web address an open action opens: the Inspector draws it as a real link. */
  href?: string | null;
  /** A connector's own tool, listed after the rest. */
  tool?: boolean;
  /** Does it, and tells the host surface it is done (the menu closes). */
  run: (event: MouseEvent) => void;
}

/** What one fold item calls itself and does to the node. */
interface FoldItem {
  label: string;
  run: (nodeId: string) => void;
}

/**
 * The one list of actions on a node, in one order: Explore, the connector's open actions, Pin, Add
 * to the selection, the path, Load from source, Collapse or Expand a branch, Hide, then the
 * connector's tools. `onDone` runs after an action ran (the menu closes itself with it).
 */
export const useNodeActions = (targetId: string | null, onDone: () => void): NodeAction[] => {
  const { brain } = useGraphStore();
  const dispatchIntent = useInteractionHubStore((s) => s.dispatchIntent);
  // Pin and "Find path to X" act on the selection, so they read only ids currently active in the
  // graph (a hidden sibling stays selected but must not be offered here).
  const selectedNodeIds = useActiveSelectedIds();
  const collapsedCleanupAnchors = useQueryProjection(selectCollapsedCleanupAnchors);
  const collapsedCleanup = collapsedCleanupAnchors.find((summary) => summary.anchorId === targetId);
  // Pin and Unpin are queries: re-read the pin state when they change (the Inspector stays open).
  const queries = useNamedQueryStore((s) => s.queries);
  // `brain` never changes identity, so the fold reads also re-run on these: the graph's structure
  // (`revision`) and the queries a fold writes (an attribute change is neither).
  const revision = useGraphRevision();
  const collapsibleBranches = useMemo(
    () => targetId ? analyzeGraphCleanup(brain).branches.filter((branch) => branch.anchorId === targetId) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is the change signal for the graph `brain` holds.
    [brain, targetId, revision]
  );
  const collapsibleNodeCount = collapsibleBranches.flatMap((branch) => branch.nodeIds).length;
  const isCollapsed = useMemo(
    () => (targetId ? isNodeCollapsed(brain, targetId) : false),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` and `queries` are the change signals for the fold.
    [targetId, brain, revision, queries]
  );

  const pinTargets = useMemo(() =>
    targetId && selectedNodeIds.has(targetId) ? Array.from(selectedNodeIds) : targetId ? [targetId] : [],
  [selectedNodeIds, targetId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `queries` is the change signal for the pin queries `areNodesPinned` reads.
  const isPinned = useMemo(() => areNodesPinned(pinTargets), [pinTargets, queries]);

  // Connector-contributed node actions come from the registry, never a hardcoded branch.
  const nodeAttrs = useMemo(() => {
    if (!targetId) return null;
    const graph = brain.graph;
    return graph.hasNode(targetId)
      ? (graph.getNodeAttributes(targetId) as BrainNodeAttributes)
      : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` and `queries` are the change signals for the node's attributes.
  }, [brain, targetId, revision, queries]);
  const connector = useMemo(
    () => (targetId ? connectorForNode(brain, targetId) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is the change signal for the graph `brain` holds.
    [brain, targetId, revision]
  );
  const connectorActions = (connector?.nodeContextActions ?? []).filter(
    (action) => !action.appliesTo || (nodeAttrs !== null && action.appliesTo(nodeAttrs)),
  );
  const toolActions = connectorActions.filter((action) => action.role !== "open");
  // A node with a web address never loses its anchor: when no open action is a link, its address joins them.
  const connectorOpenActions = connectorActions.filter((action) => action.role === "open");
  const hasLink = nodeAttrs !== null && connectorOpenActions.some((action) => action.href?.(nodeAttrs));
  const openActions =
    hasLink || !nodeAttrs || !openLinkAction.appliesTo?.(nodeAttrs)
      ? connectorOpenActions
      : [...connectorOpenActions, openLinkAction];
  const nodeSourceId = (nodeAttrs?.properties?.sourceId as string | undefined) ?? "";

  // "Load from source" is the connector's one-time fetch of this node's neighbours (Wikidata, a
  // file's Dataset): offered while they are not all in the Scene yet, in the connector's own word
  // for it on this node. The view fold only hides or shows what is already loaded.
  const needsRemoteExpand = Boolean(
    targetId && connector?.nodeExpand && !isConnectorNodeExpansionLoaded(brain, targetId)
  );
  // A fold left on a node whose graph went from the Scene (an opened file): Expand lifts it.
  const foldedAway = Boolean(targetId && needsRemoteExpand && isNodeFolded(brain, targetId));

  const alreadySelectedNodeId = useMemo(() => {
    if (selectedNodeIds.size === 1 && targetId) {
      const first = selectedNodeIds.values().next().value;
      if (first !== targetId) return first;
    }
    return null;
  }, [selectedNodeIds, targetId]);
  // The same short name the menu header shows.
  const alreadySelectedNodeLabel = useMemo(() => {
    if (!alreadySelectedNodeId) return "";
    const graph = brain.graph;
    const attrs = graph.hasNode(alreadySelectedNodeId) ? graph.getNodeAttributes(alreadySelectedNodeId) : {};
    return getDisplayLabel((attrs ?? {}) as Record<string, unknown>, alreadySelectedNodeId);
  }, [brain, alreadySelectedNodeId]);

  // A selection collected in parts (Shift-click, Groups, boxes) that this node is in: its path
  // runs through them in order (P).
  const pathParts = useMemo(() => {
    if (!targetId || !selectedNodeIds.has(targetId)) return null;
    const parts = currentSelectionParts();
    return canMakePath(parts) ? parts : null;
  }, [selectedNodeIds, targetId]);
  const pathPartsName = useMemo(() => (pathParts ? pathName(brain, pathParts) : ""), [brain, pathParts]);

  const inSelection = Boolean(targetId && selectedNodeIds.has(targetId));
  const leafCount = useMemo(
    () => (targetId ? collapsibleLeafCount(brain, targetId) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` and `queries` are the change signals for the leaves and the fold.
    [brain, targetId, revision, queries]
  );
  const connectorFold = useMemo(
    () => (nodeAttrs ? connector?.nodeExpand?.foldOf?.(nodeAttrs) ?? null : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is the change signal for the fold's members.
    [connector, nodeAttrs, revision]
  );

  // The view fold: at most ONE item, picked by this precedence, each calling the function it always did.
  const plainFold: FoldItem | null = collapsedCleanup
    ? { label: `Expand branch (${collapsedCleanup.nodeCount})`, run: (nodeId) => expandCleanupAt(nodeId) }
    : collapsibleBranches.length > 0
      ? { label: `Collapse branch (${collapsibleNodeCount})`, run: (nodeId) => collapseBranch(brain, nodeId) }
      : isCollapsed
        ? { label: "Expand branch", run: (nodeId) => toggleNodeCollapse(brain, nodeId) }
        : leafCount > 0
          ? { label: `Collapse branch (${leafCount})`, run: (nodeId) => toggleNodeCollapse(brain, nodeId) }
          : null;
  const fold: FoldItem | null = connectorFold
    ? isCollapsed
      ? { label: "Expand branch", run: (nodeId) => expandNode(brain, nodeId, connectorFold) }
      : { label: `Collapse branch (${connectorFold.nodeIds.length})`, run: (nodeId) => collapseNode(brain, nodeId, connectorFold) }
    : foldedAway
      ? null
      : plainFold;

  if (!targetId) return [];
  // Obsidian's pane uses the selection chip's words for I and P (ticket 322).
  const inObsidian = getHost().preferredLayout === "thin";
  const done = (fn: (event: MouseEvent) => void) => (event: MouseEvent) => {
    fn(event);
    onDone();
  };

  const actions: NodeAction[] = [
    {
      id: "explore",
      label: inObsidian ? "Inspect" : "Explore",
      icon: Compass,
      shortcut: shortcutKeysOf("open-inspector"),
      run: done(() => exploreNode(targetId)),
    },
    ...openActions.map((action): NodeAction => ({
      id: action.id,
      label: nodeActionLabel(action, nodeAttrs),
      icon: ExternalLink,
      title: action.title,
      hint: action.hint,
      href: nodeAttrs ? action.href?.(nodeAttrs) ?? null : null,
      run: done((event) => action.run({ nodeId: targetId, sourceId: nodeSourceId, event: event.nativeEvent })),
    })),
    {
      id: "pin",
      label: isPinned ? "Unpin node" : "Pin node",
      icon: isPinned ? PinOff : Pin,
      run: done(() => (isPinned ? unpinNodes(pinTargets) : pinNodes(pinTargets))),
    },
  ];

  if (selectedNodeIds.size > 0 && (selectedNodeIds.size > 1 || !inSelection)) {
    actions.push({
      id: "selection",
      label: inSelection ? "Take out of the selection" : "Add to the selection",
      icon: inSelection ? ListMinus : ListPlus,
      hint: "⇧ Click",
      run: done(() => selectNode(targetId, inSelection ? "remove" : "add")),
    });
  }

  if (pathParts) {
    actions.push({
      id: "path",
      label: `Path: ${pathPartsName}`,
      icon: Route,
      shortcut: shortcutKeysOf("path-from-selection"),
      run: done(() => createPathFromParts(brain, pathParts)),
    });
  } else if (alreadySelectedNodeId) {
    actions.push({
      id: "path",
      label: `${inObsidian ? "Path" : "Find path"} to ${alreadySelectedNodeLabel}`,
      icon: Route,
      run: done(() => {
        dispatchIntent({ type: "selectEnd", target: { type: "node", id: targetId }, wasDrag: false, mode: "add" });
        commitPathPlan(brain, resolvePathPlan(brain, alreadySelectedNodeId, targetId));
      }),
    });
  } else {
    actions.push({
      id: "path",
      label: inObsidian ? "Path..." : "Find path from here...",
      icon: Route,
      shortcut: shortcutKeysOf("path-from-selection"),
      run: done(() => useInteractivePathStore.getState().activate(targetId)),
    });
  }

  if (needsRemoteExpand && connector?.nodeExpand) {
    actions.push({
      id: "load-from-source",
      label: nodeExpandLabel(connector.nodeExpand, nodeAttrs),
      icon: Network,
      shortcut: shortcutKeysOf("expand-selected"),
      run: done(() => expandNodesBatched(brain, [targetId])),
    });
  }

  if (fold) {
    actions.push({
      id: "fold",
      label: fold.label,
      icon: isCollapsed || collapsedCleanup ? ChevronsUpDown : ChevronsDownUp,
      run: done(() => fold.run(targetId)),
    });
  }

  // Hide acts like Pin: on the selection when the node is in it, else on the node (key H).
  actions.push({
    id: "hide",
    label: pinTargets.length > 1 ? `Hide ${pinTargets.length} nodes` : "Hide",
    icon: EyeOff,
    shortcut: shortcutKeysOf("hide-selected"),
    run: done(() => hideSelectedNodes(pinTargets)),
  });

  for (const action of toolActions) {
    actions.push({
      id: action.id,
      label: nodeActionLabel(action, nodeAttrs),
      icon: Wrench,
      title: action.title,
      tool: true,
      run: done((event) => action.run({ nodeId: targetId, sourceId: nodeSourceId, event: event.nativeEvent })),
    });
  }
  return actions;
};
