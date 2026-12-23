import { ChevronDown, Eye, EyeOff, Scissors, Shapes } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologySchemaStore } from "@/entities/ontology/model";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import {
  selectInactiveNodeKinds,
  selectInactiveLinkKinds,
  selectPruneOrphans,
  useOntologyQueryStore,
} from "@/entities/ontology/store/ontologyQueryStore";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { SCENE_CHROME_MUTED_COLOR, SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { useSourceTypeCounts } from "@/features/scene/hooks/useSourceTypeCounts";
import { KindRowMenu } from "@/features/scene/ui/filters/KindRowMenu";
import { RelationRowMenu } from "@/features/scene/ui/filters/RelationRowMenu";
import { ROW_MAIN_ATTR } from "@/features/scene/ui/filters/RowMenu";
import { TabLookMenu } from "@/features/scene/ui/filters/TabLookMenu";
import { GroupsFilter, useShownGroupingLine } from "@/features/shell/console/GroupsFilter";
import { useSceneChromeStore } from "@/features/shell/zones/sceneChromeStore";
import { FOLDED_ICON_CLASS } from "@/features/shell/zones/sceneZones";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { getHost } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { ColorField } from "@/shared/ui";

type FilterTab = "nodes" | "links" | "groups";

const TAB =
  "flex-1 text-[9px] font-semibold uppercase tracking-wider py-0.5 rounded transition-colors text-center";
const TAB_IDLE = "text-slate-500 hover:text-slate-300";
/** A kind's or relation's row: taller where a finger points. */
const ROW = "flex w-full items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-slate-800/70 [@media(pointer:coarse)]:min-h-11";
/** The row's own control: its name and count. */
const ROW_NAME = "group flex min-w-0 flex-1 items-center gap-2 self-stretch text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded";

interface KindLegendProps {
  className?: string;
}

/**
 * The Filters card, bottom left: what the Scene shows, and how its kinds and relations look. Nodes
 * and Links tabs (counts, colours, visibility, hover preview), and while Group is on a Groups tab
 * with the Grouping's Groups, to show or hide (`GroupsFilter`; the Grouping itself is the
 * toolbar's Group menu). It grows up from its corner; each list scrolls inside it.
 *
 * A row's menu holds what the Visual Style Panel did (scene-chrome R18, R20): right-click, the
 * context-menu key or Shift+F10, or the row's ⋯ button (`filters/RowMenu.tsx`). A kind's dot is
 * its colour swatch. Each tab's Show all row has the same kind of menu for the "All" looks (R19).
 *
 * Folded (the default) it is one `Shapes` icon button with the number of node kinds filtered out
 * (scene-chrome R12, F34). The fold is `useSceneChromeStore`'s, per browser.
 */
export const KindLegend = ({ className }: KindLegendProps) => {
  const brain = useGraphStore((s) => s.brain);
  const nodeTags = useOntologySchemaStore((s) => s.nodeTags);
  const linkTags = useOntologySchemaStore((s) => s.linkTags);
  const getNodeColor = useOntologySchemaStore((s) => s.getNodeColor);
  // A kind's colour picked in its menu wins over its Dataset's, as the Scene draws it.
  const kindLooks = useGraphVisualStyleStore((s) => s.look.node.kinds);
  const relationLooks = useGraphVisualStyleStore((s) => s.look.link.relations);
  const allLinksColor = useGraphVisualStyleStore((s) => s.look.link.color);
  const { availableByKind, inWorldCounts } = useSourceTypeCounts();

  const [chosenTab, setActiveTab] = useState<FilterTab>("nodes");
  const groupingLine = useShownGroupingLine();
  // With Group off there is no Groups tab, and the card falls back to Nodes.
  const activeTab: FilterTab = chosenTab === "groups" && !groupingLine ? "nodes" : chosenTab;
  useEffect(() => {
    if (!groupingLine && chosenTab === "groups") setActiveTab("nodes");
  }, [groupingLine, chosenTab]);
  // Folded by default: open, the card covers the Scene's bottom left, where the graph often is.
  const phone = useIsPhone();
  // A relation with no colour of its own draws as the Scene's edge ink (`SCENE_EDGE_REST_COLOR`), per theme.
  const relationDefaultColor = useSceneTheme().edge.rest;
  // A phone keeps its own fold, folded until the person opens it there (ticket semantra/scene-ux/095).
  const open = useSceneChromeStore((state) => (phone ? state.filtersOpenPhone : state.filtersOpen));
  // Where the keyboard goes once a fold or an unfold from the card's own controls has rendered (F7).
  const focusAfter = useRef<"folded" | "open" | null>(null);
  const foldedRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const setOpen = (next: boolean) => {
    focusAfter.current = next ? "open" : "folded";
    const chrome = useSceneChromeStore.getState();
    (phone ? chrome.setFiltersOpenPhone : chrome.setFiltersOpen)(next);
  };
  useLayoutEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === "folded" && !open) foldedRef.current?.focus();
    if (target === "open" && open) cardRef.current?.querySelector<HTMLElement>('[role="tab"]')?.focus();
  }, [open]);

  const pruneOrphans = useQueryProjection(selectPruneOrphans);
  const inactiveNodeKinds = useQueryProjection(selectInactiveNodeKinds);
  const inactiveLinkKinds = useQueryProjection(selectInactiveLinkKinds);

  const {
    setNodeKindActive,
    setAllNodeKindsActive,
    setLinkKindActive,
    setAllLinkKindsActive,
    togglePruneOrphans,
  } = useOntologyQueryStore(
    useShallow((s) => ({
      setNodeKindActive: s.setNodeKindActive,
      setAllNodeKindsActive: s.setAllNodeKindsActive,
      setLinkKindActive: s.setLinkKindActive,
      setAllLinkKindsActive: s.setAllLinkKindsActive,
      togglePruneOrphans: s.togglePruneOrphans,
    }))
  );

  const setKindLook = useGraphVisualStyleStore((s) => s.setKindLook);
  const setRelationLook = useGraphVisualStyleStore((s) => s.setRelationLook);
  const setPreview = useOntologyPreviewStore((s) => s.setPreview);
  const clearPreview = useOntologyPreviewStore((s) => s.clearPreview);

  const kinds = useMemo(() => {
    const names = new Set<string>([...nodeTags, ...availableByKind.keys()]);
    // In a host pane (ticket 311) a kind no node has any more (a `Type:` line taken out) gets no
    // row, unless it is switched off: that row is the way to switch it on again.
    const inHostPane = getHost().preferredLayout === "thin";
    return [...names]
      .map((kind) => ({ kind, count: availableByKind.get(kind) ?? 0 }))
      .filter(({ kind, count }) => !inHostPane || count > 0 || inactiveNodeKinds.has(kind))
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
  }, [nodeTags, availableByKind, inactiveNodeKinds]);

  const availableByLink = useMemo(() => {
    const counts = new Map<string, number>();
    brain.graph.forEachEdge((_id, attrs) => {
      const kind = attrs.type;
      if (!kind) return;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `inWorldCounts` is a deliberate cache-bust: it forces recompute when the graph's in-scene edge counts change (the mutable graph is read inside via forEachEdge).
  }, [brain, inWorldCounts]);

  const links = useMemo(() => {
    const names = new Set<string>([...linkTags, ...availableByLink.keys()]);
    return [...names]
      .map((kind) => ({ kind, count: availableByLink.get(kind) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
  }, [linkTags, availableByLink]);

  const hiddenNodeCount = useMemo(() => {
    return kinds.filter(({ kind }) => inactiveNodeKinds.has(kind)).length;
  }, [kinds, inactiveNodeKinds]);

  const hiddenLinkCount = useMemo(() => {
    return links.filter(({ kind }) => inactiveLinkKinds.has(kind)).length;
  }, [links, inactiveLinkKinds]);

  if (kinds.length === 0 && links.length === 0) return null;

  if (!open) {
    return (
      <button
        ref={foldedRef}
        type="button"
        {...tourAnchorProps("filters")}
        aria-label={hiddenNodeCount > 0 ? `Filters, ${hiddenNodeCount} hidden. Open the Filters` : "Filters. Open the Filters"}
        aria-expanded={false}
        title="Open the Filters"
        onClick={() => setOpen(true)}
        className={cn(
          "pointer-events-auto inline-flex shrink-0 select-none items-center justify-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/85 px-3 text-slate-300 shadow-lg shadow-black/40 backdrop-blur-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          phone ? FOLDED_ICON_CLASS.phone : FOLDED_ICON_CLASS.desktop,
          className
        )}
      >
        <Shapes aria-hidden className="h-4 w-4 text-violet-400/80" />
        {hiddenNodeCount > 0 ? <span className="font-mono text-[12px] leading-none">{hiddenNodeCount}</span> : null}
      </button>
    );
  }

  return (
    <div
      ref={cardRef}
      {...tourAnchorProps("filters")}
      className={cn(
        "pointer-events-auto flex max-h-[min(calc(var(--scene-h,100vh)_*_0.7),600px)] w-[min(280px,100%)] max-w-full select-none flex-col rounded-lg border border-slate-700/70 bg-slate-900/85 p-2.5 text-slate-200 shadow-lg shadow-black/40 backdrop-blur-sm",
        className
      )}
    >
      <div className="flex items-center gap-1.5 px-0.5 pb-1">
        <Shapes className="h-3 w-3 text-violet-400/80" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
          Filters
        </span>
        <div className="h-px flex-1 bg-gradient-to-r from-slate-700/60 to-transparent" />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-slate-500 hover:text-slate-300 transition-colors p-2 -m-2 flex items-center justify-center"
          aria-label="Fold the Filters"
          title="Fold the Filters"
        >
          <ChevronDown aria-hidden className="h-3 w-3" />
        </button>
      </div>

      <div className="mt-1.5 flex min-h-0 flex-col gap-2">
        <div role="tablist" aria-label="Filters" className="flex shrink-0 border-b border-slate-800 pb-1 gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "nodes"}
            onClick={() => setActiveTab("nodes")}
            className={cn(
              TAB,
              activeTab === "nodes"
                ? "bg-violet-500/20 text-violet-300 border-b border-violet-500/60 font-bold"
                : TAB_IDLE
            )}
          >
            Nodes ({kinds.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "links"}
            onClick={() => setActiveTab("links")}
            className={cn(
              TAB,
              activeTab === "links"
                ? "bg-emerald-500/20 text-emerald-300 border-b border-emerald-500/60 font-bold"
                : TAB_IDLE
            )}
          >
            Links ({links.length})
          </button>
          {groupingLine ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "groups"}
              onClick={() => setActiveTab("groups")}
              className={cn(
                TAB,
                activeTab === "groups"
                  ? "bg-violet-500/20 text-violet-300 border-b border-violet-500/60 font-bold"
                  : TAB_IDLE
              )}
            >
              Groups
            </button>
          ) : null}
        </div>

        {activeTab === "groups" && groupingLine ? (
          <GroupsFilter line={groupingLine} />
        ) : activeTab === "nodes" ? (
          <>
            <TabLookMenu
              part="node"
              className="flex items-center gap-1 py-0.5 pl-0.5 text-[10px] text-slate-500"
              trigger={
                <>
                  <span className="tabular-nums">
                    {hiddenNodeCount > 0
                      ? `${kinds.length - hiddenNodeCount}/${kinds.length} shown`
                      : "All shown"}
                  </span>
                  {hiddenNodeCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setAllNodeKindsActive(kinds.map((k) => k.kind), true)}
                      className="ml-auto inline-flex items-center gap-0.5 text-violet-300 hover:text-violet-100 transition-colors"
                    >
                      <Eye className="h-3 w-3" />
                      show all
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAllNodeKindsActive(kinds.map((k) => k.kind), false)}
                      className="ml-auto inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-300 transition-colors"
                    >
                      <EyeOff className="h-3 w-3" />
                      hide all
                    </button>
                  )}
                </>
              }
            />

            <ul className="flex max-h-[min(calc(var(--scene-h,100vh)_*_0.4),300px)] flex-col gap-0.5 overflow-y-auto pr-1">
              {kinds.length === 0 ? (
                <li className="text-[10px] text-slate-500 italic px-1 py-0.5">No kinds</li>
              ) : (
                kinds.map(({ kind, count }) => {
                  const active = !inactiveNodeKinds.has(kind);
                  const color = kindLooks[kind]?.color ?? getNodeColor(kind);
                  return (
                    <KindRowMenu
                      key={kind}
                      kind={kind}
                      count={count}
                      active={active}
                      color={color}
                      className={ROW}
                      onToggle={() => setNodeKindActive(kind, !active)}
                      onShowOnly={() => {
                        // Show this one first, so the Scene is never all hidden in between.
                        setNodeKindActive(kind, true);
                        setAllNodeKindsActive(
                          kinds.filter((other) => other.kind !== kind).map((other) => other.kind),
                          false
                        );
                      }}
                      trigger={
                        <>
                          {/* The kind's dot is its colour swatch: it opens the picker. */}
                          <span className={cn("flex shrink-0 items-center justify-center px-0.5 transition-all", !active && "scale-75 opacity-35")}>
                            <ColorField
                              variant="swatch"
                              color={active ? color : SCENE_CHROME_MUTED_COLOR}
                              label={kind}
                              title={`Change the colour of ${kind}`}
                              changed={kindLooks[kind]?.color !== undefined}
                              swatches={SCENE_NODE_TYPE_PALETTE}
                              resetLabel="Back to the Dataset's"
                              onPick={(picked) => setKindLook(kind, { color: picked })}
                              onReset={() => setKindLook(kind, { color: undefined })}
                            />
                          </span>
                          <button
                            type="button"
                            {...{ [ROW_MAIN_ATTR]: "" }}
                            onClick={() => setNodeKindActive(kind, !active)}
                            onMouseEnter={() => {
                              const sub = brain.getLiveSubgraphForKinds({ nodeKinds: [kind] });
                              setPreview(sub.nodes, null);
                            }}
                            onMouseLeave={clearPreview}
                            title={`${active ? "Hide" : "Show"} ${kind} (${count})`}
                            className={ROW_NAME}
                          >
                            <span
                              className={cn(
                                "flex-1 truncate text-slate-200 group-hover:text-white transition-colors",
                                !active && "text-slate-500 line-through decoration-slate-600 group-hover:text-slate-400"
                              )}
                            >
                              {kind}
                            </span>
                            <span className="tabular-nums text-[9px] text-slate-500">{count}</span>
                          </button>
                        </>
                      }
                    />
                  );
                })
              )}
            </ul>
          </>
        ) : (
          <>
            <TabLookMenu
              part="link"
              className="flex items-center gap-1.5 py-0.5 pl-0.5 text-[10px] text-slate-500"
              trigger={
                <>
                  <span className="tabular-nums flex-shrink-0">
                    {hiddenLinkCount > 0
                      ? `${links.length - hiddenLinkCount}/${links.length} shown`
                      : "All shown"}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePruneOrphans}
                      className={cn(
                        "inline-flex items-center gap-0.5 transition-colors",
                        pruneOrphans ? "text-emerald-300 hover:text-emerald-100" : "text-slate-500 hover:text-slate-300"
                      )}
                      title="Prune orphans: hide nodes left with no visible link"
                    >
                      <Scissors className="h-3 w-3" />
                      prune
                    </button>
                    {hiddenLinkCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setAllLinkKindsActive(links.map((l) => l.kind), true)}
                        className="inline-flex items-center gap-0.5 text-emerald-300 hover:text-emerald-100 transition-colors"
                      >
                        <Eye className="h-3 w-3" />
                        show all
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAllLinkKindsActive(links.map((l) => l.kind), false)}
                        className="inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-300 transition-colors"
                      >
                        <EyeOff className="h-3 w-3" />
                        hide all
                      </button>
                    )}
                  </div>
                </>
              }
            />

            <ul className="flex max-h-[min(calc(var(--scene-h,100vh)_*_0.4),300px)] flex-col gap-0.5 overflow-y-auto pr-1">
              {links.length === 0 ? (
                <li className="text-[10px] text-slate-500 italic px-1 py-0.5">No links</li>
              ) : (
                links.map(({ kind, count }) => {
                  const active = !inactiveLinkKinds.has(kind);
                  const ownColor = relationLooks[kind]?.color;
                  const color = ownColor ?? allLinksColor ?? relationDefaultColor;
                  // Hidden, a relation's own colour stays (dimmed); one without wears the muted chrome, as a kind does.
                  const dotColor = active ? color : ownColor ?? SCENE_CHROME_MUTED_COLOR;
                  return (
                    <RelationRowMenu
                      key={kind}
                      relation={kind}
                      count={count}
                      active={active}
                      className={ROW}
                      onToggle={() => setLinkKindActive(kind, !active)}
                      onShowOnly={() => {
                        const others = links.filter((other) => other.kind !== kind).map((other) => other.kind);
                        setLinkKindActive(kind, true);
                        if (others.length > 0) setAllLinkKindsActive(others, false);
                      }}
                      trigger={
                        <>
                          {/* The relation's dot is its colour swatch, as a kind's is; hidden, it dims. */}
                          <span className={cn("flex shrink-0 items-center justify-center px-0.5 transition-all", !active && "scale-75 opacity-35")}>
                            <ColorField
                              variant="swatch"
                              color={dotColor}
                              label={kind}
                              title={`Change the colour of ${kind}`}
                              changed={ownColor !== undefined}
                              swatches={SCENE_NODE_TYPE_PALETTE}
                              resetLabel="Back to all links'"
                              onPick={(picked) => setRelationLook(kind, { color: picked })}
                              onReset={() => setRelationLook(kind, { color: undefined })}
                            />
                          </span>
                          <button
                            type="button"
                            {...{ [ROW_MAIN_ATTR]: "" }}
                            onClick={() => setLinkKindActive(kind, !active)}
                            onMouseEnter={() => {
                              const sub = brain.getLiveSubgraphForKinds({ linkKinds: [kind] });
                              setPreview(sub.nodes, sub.edges);
                            }}
                            onMouseLeave={clearPreview}
                            title={`${active ? "Hide" : "Show"} ${kind} (${count})`}
                            className={ROW_NAME}
                          >
                            <span
                              className={cn(
                                "flex-1 truncate text-slate-200 group-hover:text-white transition-colors",
                                !active && "text-slate-500 line-through decoration-slate-600 group-hover:text-slate-400"
                              )}
                            >
                              {kind}
                            </span>
                            <span className="tabular-nums text-[9px] text-slate-500">{count}</span>
                          </button>
                        </>
                      }
                    />
                  );
                })
              )}
            </ul>
          </>
        )}
      </div>
    </div>
  );
};
