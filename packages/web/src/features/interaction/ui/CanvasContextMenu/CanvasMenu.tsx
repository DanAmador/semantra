import { Fragment, useMemo, type ReactNode } from "react";
import type { Vector3Like } from "three";

import { MenuItem, MenuSeparator, SubMenu } from "./menuPrimitives";

import { sinkNames } from "@/features/interaction/lib/sinkNames";
import { useGraphStore } from "@/entities/brain/store";
import { useMeaningPendingStore } from "@/entities/query/lib/importedConnector/meaningPending";
import { DEFAULT_NOTE_GROUPS, MAX_NOTE_GROUPS, MIN_NOTE_GROUPS, NOTE_GROUPS_LABEL } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import {
  analyzeGraphCleanup,
  cleanUpGraph,
  expandGraphCleanup,
  isGraphCleanupActive,
} from "@/features/interaction/lib/cleanupGraph";
import {
  collapseToSelection,
  selectionKeepSet,
} from "@/features/interaction/lib/collapseToSelection";
import {
  canCollapseCommunities,
  canExpandCommunities,
  collapseCommunities,
  communityFoldOf,
  expandCommunities,
  foldEvery,
  layerFoldOf,
} from "@/features/interaction/lib/communityFold";
import {
  expandNodesBatched,
  findExpandableNodeIds,
} from "@/features/interaction/lib/expandNodes";
import {
  canMakePath,
  createPathFromParts,
  currentSelectionParts,
  pathName,
} from "@/features/interaction/lib/pathFromSelection";
import { useActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { groupNotesByMeaning, noteGroupCountOf, noteGroupsReadiness } from "@/features/scene/query-explorer/noteGroupsDoor";
import { CAPTURE_LABEL, captureSceneBlock, useCaptureState } from "@/features/scene/sequence/captureSceneBlock";
import { addSemanticSinkAt } from "@/features/scene/ui/semanticSinkInteractions";
import { getHost } from "@/shared/host/currentHost";
import { useSimulationConfigStore } from "@/shared/store";


interface CanvasMenuProps {
  worldPosition: Vector3Like;
  screenPosition: { x: number; y: number };
  onClose: () => void;
}

const NOTE_GROUP_COUNTS = Array.from({ length: MAX_NOTE_GROUPS - MIN_NOTE_GROUPS + 1 }, (_, index) => MIN_NOTE_GROUPS + index);

const isDefaultOriginGravitySink = (sink: unknown) => {
  const typed = sink as { id?: unknown; position?: Partial<Vector3Like> } | null;
  if (!typed || String(typed.id ?? "") !== "origin") return false;
  const position = typed.position ?? {};
  return (
    Number(position.x ?? 0) === 0 &&
    Number(position.y ?? 0) === 0 &&
    Number(position.z ?? 0) === 0
  );
};

export const CanvasMenu = ({ worldPosition, screenPosition, onClose }: CanvasMenuProps) => {
  const { brain } = useGraphStore();
  // K1 fix round 2: this menu acts on the selection (Load selected from source,
  // Focus on selection), so it must read only the ids currently active in
  // the graph — a hidden/out-of-Block sibling stays selected but must not be
  // offered here.
  const selectedNodeIds = useActiveSelectedIds();

  // The menu remounts every time it opens, so this reads the current derived
  // visibility once without adding a live subscription to the context menu.
  const cleanupAnalysis = useMemo(() => analyzeGraphCleanup(brain), [brain]);
  const cleanupActive = isGraphCleanupActive();
  const capture = useCaptureState();
  // Grouped by Communities, Collapse and Expand fold the Scene through Louvain's levels instead
  // (ticket semantra/supernodes/050). A clean up already made is expanded first, so it is never stranded.
  const queries = useNamedQueryStore((state) => state.queries);
  const communityFold = useMemo(() => (cleanupActive ? null : communityFoldOf(brain, queries)), [brain, queries, cleanupActive]);
  // In a host's pane any other Grouping has Collapse all too: every Group into its hub.
  const paneFold = useMemo(
    () => (cleanupActive || communityFold || getHost().preferredLayout !== "thin" ? null : layerFoldOf(brain, queries)),
    [brain, queries, cleanupActive, communityFold]
  );

  // "Group by meaning" is offered for each open Dataset that has meaning, or has it on the way.
  const attachedSources = useSceneDataSourceStore((state) => state.attachedSources);
  useMeaningPendingStore((state) => state.pending);
  const groupable = [...attachedSources.values()]
    .map((source) => ({ ...source, readiness: noteGroupsReadiness(source.sourceId) }))
    .filter(({ readiness }) => readiness !== "none");

  // Loading several selected nodes at once bins their WDQS calls into one
  // request (see expandNodesBatched). Only worth offering for 2+; a single node
  // is already served by the per-node menu's "Load from source".
  const expandableSelected = useMemo(
    () => findExpandableNodeIds(brain, selectedNodeIds),
    [brain, selectedNodeIds]
  );

  // Focus on selection keeps the selection + its 1-hop neighbourhood and hides
  // the rest, the lever for cyclic/interconnected clusters degree collapse can't
  // touch. Offer it only when a selection exists and something falls outside it.
  const collapseToSelectionHidden = useMemo(() => {
    if (selectedNodeIds.size === 0) return 0;
    const keep = selectionKeepSet(brain, selectedNodeIds, 1);
    let hidden = 0;
    brain.graph.forEachNode((id) => {
      if (!keep.has(id)) hidden += 1;
    });
    return hidden;
  }, [brain, selectedNodeIds]);

  // The path through the selection's parts, as P makes it.
  const pathParts = useMemo(() => {
    if (selectedNodeIds.size === 0) return null;
    const parts = currentSelectionParts();
    return canMakePath(parts) ? parts : null;
  }, [selectedNodeIds]);

  const handleMakePath = () => {
    if (pathParts) createPathFromParts(brain, pathParts);
    onClose();
  };

  const handleCleanUpGraph = () => {
    cleanUpGraph(brain);
    onClose();
  };

  const handleCollapseCommunities = () => {
    if (communityFold) void collapseCommunities(communityFold);
    onClose();
  };

  const handleExpandCommunities = () => {
    if (communityFold) void expandCommunities(communityFold);
    onClose();
  };

  const handleFoldEvery = (collapsed: boolean) => {
    if (paneFold) void foldEvery(paneFold, collapsed);
    onClose();
  };

  const handleExpandCleanup = () => {
    expandGraphCleanup();
    onClose();
  };

  const handleCollapseToSelection = () => {
    collapseToSelection(brain, selectedNodeIds, 1);
    onClose();
  };

  const handleExpandSelected = () => {
    expandNodesBatched(brain, selectedNodeIds);
    onClose();
  };

  const addGravitySink = () => {
    const sim = useSimulationConfigStore.getState();
    const id = `sink-${Date.now().toString(36)}`;
    const nextSink = {
      id,
      position: {
        x: worldPosition.x,
        y: worldPosition.y,
        z: worldPosition.z ?? 0,
      },
      strength01: 1,
    };
    sim.updateForceSpecSinks("gravitySinks", (prev) => {
      if (prev.length === 1 && isDefaultOriginGravitySink(prev[0])) {
        return [nextSink];
      }
      return [...prev, nextSink];
    });
    sim.patchForceSpec("gravitySinks", { enabled: true });
    sim.setForceGizmoEnabled("gravitySinks", true);
    sim.setDebugForceGizmosEnabled(true);
    onClose();
  };

  const addSemanticSink = () => {
    addSemanticSinkAt(worldPosition, {
      openEditor: true,
      screenPosition,
    });
  };

  // Three groups, in this order: Add, Selection, Graph. A separator goes only between groups
  // that both have items, so an empty group leaves no leading, trailing or doubled rule.
  const addGroup: ReactNode[] = [
    // No "Node" until an Authored dataset can hold one (#156); it did nothing (#148 H7).
    <SubMenu key="add" label="Add">
      <MenuItem onClick={addGravitySink}>{sinkNames().gravity}</MenuItem>
      <MenuItem onClick={addSemanticSink}>{sinkNames().semantic}</MenuItem>
    </SubMenu>,
  ];

  const selectionGroup: ReactNode[] = [];
  if (pathParts) {
    selectionGroup.push(
      <MenuItem key="path" onClick={handleMakePath} shortcut={shortcutKeysOf("path-from-selection")}>
        <span className="min-w-0 max-w-[16rem] truncate" title={pathName(brain, pathParts)}>
          Path: {pathName(brain, pathParts)}
        </span>
      </MenuItem>,
    );
  }
  if (expandableSelected.length >= 2) {
    selectionGroup.push(
      <MenuItem key="load" onClick={handleExpandSelected} shortcut={shortcutKeysOf("expand-selected")}>
        Load selected from source ({expandableSelected.length})
      </MenuItem>,
    );
  }
  if (collapseToSelectionHidden > 0) {
    selectionGroup.push(
      <MenuItem key="focus" onClick={handleCollapseToSelection}>
        Focus on selection
      </MenuItem>,
    );
  }

  const cleanupItem: ReactNode = cleanupActive ? (
    <MenuItem key="cleanup" onClick={handleExpandCleanup}>
      Expand all
    </MenuItem>
  ) : (
    <MenuItem key="cleanup" onClick={handleCleanUpGraph} disabled={cleanupAnalysis.nodeIds.length === 0}>
      Collapse all
    </MenuItem>
  );

  const graphGroup: ReactNode[] = communityFold
    ? [
        <MenuItem key="collapse" onClick={handleCollapseCommunities} disabled={!canCollapseCommunities(communityFold)}>
          {canCollapseCommunities(communityFold)
            ? `Collapse (level ${communityFold.layer + 1} of ${communityFold.rungs})`
            : "Collapse"}
        </MenuItem>,
        <MenuItem key="expand" onClick={handleExpandCommunities} disabled={!canExpandCommunities(communityFold)}>
          {canExpandCommunities(communityFold)
            ? communityFold.layer > 1
              ? `Expand (level ${communityFold.layer - 1} of ${communityFold.rungs})`
              : "Expand (all nodes)"
            : "Expand"}
        </MenuItem>,
      ]
    : paneFold
      ? [
          <MenuItem key="collapse" onClick={() => handleFoldEvery(true)} disabled={paneFold.layer === paneFold.rungs && !paneFold.own}>
            Collapse all
          </MenuItem>,
          ...(canExpandCommunities(paneFold)
            ? [
                <MenuItem key="expand" onClick={() => handleFoldEvery(false)}>
                  Expand all
                </MenuItem>,
              ]
            : []),
        ]
      : [cleanupItem];

  const groupByMeaningItems: ReactNode[] = groupable.map(({ sourceId, sourceName, readiness }) => {
    const label = groupable.length > 1 ? `${NOTE_GROUPS_LABEL}: ${sourceName}` : NOTE_GROUPS_LABEL;
    const run = (count?: number) => {
      void groupNotesByMeaning(sourceId, count);
      onClose();
    };
    if (readiness === "waiting") {
      return (
        <MenuItem key={`group:${sourceId}`} onClick={() => run()} title="Similar is still reading your notes.">
          {label} (waits for Similar)
        </MenuItem>
      );
    }
    const current = noteGroupCountOf(sourceId);
    return (
      <SubMenu key={`group:${sourceId}`} label={label}>
        {NOTE_GROUP_COUNTS.map((count) => (
          <MenuItem
            key={count}
            onClick={() => run(count)}
            hint={count === current ? "current" : current === null && count === DEFAULT_NOTE_GROUPS ? "default" : undefined}
          >
            {count} groups
          </MenuItem>
        ))}
      </SubMenu>
    );
  });

  // The first capture opens the Timeline Panel, which the menu would cover: it closes on the click.
  const captureGroup: ReactNode[] = [
    <MenuItem
      key="capture"
      onClick={() => {
        captureSceneBlock();
        onClose();
      }}
      disabled={capture.disabled}
      title={capture.title}
    >
      {CAPTURE_LABEL}
    </MenuItem>,
  ];

  return (
    <>
      {[addGroup, selectionGroup, [...graphGroup, ...groupByMeaningItems], captureGroup]
        .filter((group) => group.length > 0)
        .map((group, index) => (
          <Fragment key={index}>
            {index > 0 && <MenuSeparator />}
            {group}
          </Fragment>
        ))}
    </>
  );
};
