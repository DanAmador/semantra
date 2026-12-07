import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { FrozenGroupingLine } from "./FrozenGroupingLine";
import {
  buildQueryDependencyGraph,
  filterQueryDependencyNodes,
} from "./queryDependencyGraph";
import { QueryRow } from "./QueryRow";
import { QueryRowDetail } from "./QueryRowDetail";
import { laneWord } from "./queryRowGlyph";
import { createQueryRowPreview } from "./queryRowPreview";
import { foldLegacyLabelRows } from "./rowLabelCommands";
import { useQueryRegistry } from "./useQueryRegistry";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import { FloatingHudSurface } from "@/features/scene/panels/shared";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { cn } from "@/shared/lib/utils";
import { Button, Input, PanelEmptyState } from "@/shared/ui";
// Imports the primitive module directly; reconcile to the shared/ui barrel once it exports IconButton.
import { IconButton } from "@/shared/ui/primitives/icon-button";

export type { QueryListItem } from "./useQueryRegistry";

/** Per-badge accent so the lane reads at a glance, consistent with the composer. */
const BADGE_CLASS: Record<string, string> = {
  select: "border-violet-400/40 text-violet-200",
  highlight: "border-amber-400/40 text-amber-200",
  dim: "border-slate-400/40 text-slate-300",
  hide: "border-rose-400/40 text-rose-300",
  pipeline: "border-sky-400/40 text-sky-300",
  rag: "border-violet-400/40 text-violet-300",
  semantic: "border-violet-400/40 text-violet-300",
  loadAll: "border-violet-400/40 text-violet-300",
  sink: "border-fuchsia-400/40 text-fuchsia-300",
};

/** The palette's key as the shortcut table prints it ("⌘K / Ctrl+K"), so it reads right off a Mac too. */
const PALETTE_KEYS = shortcutKeysOf("toggle-command-palette") ?? "⌘K / Ctrl+K";

/**
 * The Scene's own queries (`system` rows: the selection, the live Group by, imports) sit behind this
 * filter. People words (ticket 072): "automatic", never the engine's "system".
 */
const AUTOMATIC = {
  word: "Automatic",
  show: "Show the queries the Scene keeps by itself, such as the selection and the Group by",
  hide: "Hide the queries the Scene keeps by itself",
} as const;

/**
 * A read/filter surface: one peer row per logical query, authoring stays in the command palette. A
 * frozen copy of the Group by is a row of its own (`FrozenGroupingLine`: what keeps it, Use, Remove;
 * ticket 072), never a switch, since a copy draws nothing.
 */
export const QueryRegistry = () => {
  const namedQueries = useNamedQueryStore((state) => state.queries);
  const items = useQueryRegistry();
  // A phone has no keyboard shortcut: the top bar's search button is its way into the palette (ticket 084).
  const phone = useIsPhone();
  const [text, setText] = useState("");
  const [showSystem, setShowSystem] = useState(false);
  const [lanes, setLanes] = useState<Set<string>>(new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const previewRef = useRef<ReturnType<typeof createQueryRowPreview>>();
  if (!previewRef.current) previewRef.current = createQueryRowPreview();
  useEffect(() => () => previewRef.current?.dispose(), []);

  const graph = useMemo(() => buildQueryDependencyGraph(items), [items]);
  const nodes = useMemo(
    () => filterQueryDependencyNodes(graph, { text, showSystem, lanes }),
    [graph, text, showSystem, lanes],
  );
  const systemCount = useMemo(() => items.filter((item) => item.system).length, [items]);
  const availableLanes = useMemo(() => {
    // Appearance actions first, then composable producers, then remote operation
    // kinds (the registry badges a remote row with its operation).
    const order = [
      "label", "highlight", "dim", "hide",
      "pipeline", "compound", "sink",
      "load", "lookup", "path", "match", "semantic",
    ];
    const present = new Set(items.filter((item) => showSystem || !item.system).map((item) => item.badge));
    return [...order.filter((lane) => present.has(lane)), ...[...present].filter((lane) => !order.includes(lane)).sort()];
  }, [items, showSystem]);

  useEffect(() => {
    setLanes((previous) => {
      const next = new Set([...previous].filter((lane) => availableLanes.includes(lane)));
      return next.size === previous.size ? previous : next;
    });
  }, [availableLanes]);

  useEffect(() => {
    foldLegacyLabelRows(namedQueries);
  }, [namedQueries]);

  const toggleLane = (lane: string) => setLanes((previous) => {
    const next = new Set(previous);
    if (next.has(lane)) next.delete(lane);
    else next.add(lane);
    return next;
  });
  const filterText = text.trim();
  const filteredToEmpty = nodes.length === 0 && items.length > 0 && filterText.length > 0;
  const inspectedItem = items.find((item) => item.id === inspectedId);
  const highlightedIds = useMemo(() => new Set(graph.edges.flatMap((edge) => edge.fromId === hoveredId ? [edge.toId] : edge.toId === hoveredId ? [edge.fromId] : [])), [graph.edges, hoveredId]);
  const openPaletteWithText = (phrase: string) => {
    const palette = useCommandPaletteStore.getState();
    palette.open();
    palette.setQuery(phrase);
    setText("");
  };

  return (
    <section
      className={cn(
        "min-w-0",
        // Responsive inspector: list + detail sit side-by-side when wide, wrap
        // below when narrow; both columns grow/shrink with no hard pixel floor.
        inspectedItem && "flex flex-wrap items-start gap-1.5"
      )}
    >
      <div className="min-w-0 grow shrink basis-56 space-y-1.5">
      <div className="flex items-center gap-1.5 pb-0.5 pl-0.5">
        <span className="whitespace-nowrap shrink-0 text-[10px] tabular-nums text-slate-500">
          {nodes.length} {nodes.length === 1 ? "query" : "queries"}
        </span>
        <div className="h-px min-w-0 flex-1 bg-gradient-to-r from-slate-700/50 to-transparent" />
        {systemCount > 0 && <button type="button" onClick={() => setShowSystem((value) => !value)} aria-pressed={showSystem} className={cn("inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded px-1.5 py-0.5 text-[12px] transition-colors", showSystem ? "text-violet-300 hover:text-violet-100" : "text-slate-400 hover:text-slate-300")} title={showSystem ? AUTOMATIC.hide : AUTOMATIC.show}>
          {showSystem ? <Eye aria-hidden="true" className="h-3 w-3" /> : <EyeOff aria-hidden="true" className="h-3 w-3" />} {AUTOMATIC.word} · {systemCount}
        </button>}
      </div>

      <Input
        aria-label="Filter queries"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && filteredToEmpty) {
            event.preventDefault();
            openPaletteWithText(filterText);
          }
        }}
        placeholder="Filter queries"
      />
      {availableLanes.length > 1 && <div className="flex flex-wrap items-center gap-1">
        {/* 12px, not 9px: 9 is off the ratified type scale (12·13·14·15·18·24·32),
            and slate-500 at that size measured 3.08:1 against the panel surface,
            under the 4.5:1 floor. slate-400 clears it (WCAG 1.4.3). */}
        {availableLanes.map((lane) => <button key={lane} type="button" onClick={() => toggleLane(lane)} aria-pressed={lanes.has(lane)} className={cn("inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[12px] font-medium transition-colors", lanes.has(lane) ? BADGE_CLASS[lane] ?? "border-slate-500 text-slate-200" : "border-slate-700/70 text-slate-400 hover:border-slate-600 hover:text-slate-300")}>{laneWord(lane)}</button>)}
        {lanes.size > 0 && <button type="button" onClick={() => setLanes(new Set())} className="px-1 text-[12px] text-slate-400 hover:text-slate-300">clear</button>}
      </div>}

      {nodes.length === 0 ? (
        filteredToEmpty ? <div className="space-y-1.5 rounded-md border border-slate-800 bg-slate-900/40 p-3">
          <p className="text-center text-[11px] text-slate-400">No queries match <span className="font-mono text-slate-200">“{filterText}”</span>.</p>
          <Button size="sm" className="w-full justify-center" onClick={() => openPaletteWithText(filterText)}>Search Wikidata for “{filterText}”{phone ? "" : ` (${PALETTE_KEYS})`}</Button>
          <Button size="sm" variant="ghost" className="w-full justify-center text-slate-400 hover:text-slate-200" onClick={() => setText("")}>Clear filter</Button>
        </div> : items.length === 0 ? null : <PanelEmptyState title="No matches" description="No queries match the filter." />
      ) : <div className="min-w-0 space-y-0.5">
        {nodes.map((node) => {
          if (node.primary.frozenCopy) return <FrozenGroupingLine key={node.id} line={node.primary.frozenCopy} />;
          return <QueryRow
          key={node.id}
          item={node.primary}
          derived={node.derived}
          queryFolderId={node.queryFolderId}
          highlighted={highlightedIds.has(node.id)}
          onHoverChange={setHoveredId}
          onPreviewEnter={(item) => previewRef.current?.enter(item)}
          onPreviewLeave={() => previewRef.current?.leave()}
          onInspect={(item) => setInspectedId(item.id)}
        />;
        })}
      </div>}
      </div>
      {inspectedItem && <FloatingHudSurface as="aside" shape="panel" data-query-inspector-id={inspectedItem.id} className="min-w-0 grow shrink basis-56 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
          <div className="min-w-0"><p className="truncate text-xs text-slate-100">{inspectedItem.label}</p><p className="text-[12px] tabular-nums text-slate-400">{inspectedItem.nodeIds.length} {inspectedItem.nodeIds.length === 1 ? "node" : "nodes"}</p></div>
          <IconButton icon={X} label="Close query result" size="sm" onClick={() => setInspectedId(null)} />
        </div>
        <QueryRowDetail item={inspectedItem} />
      </FloatingHudSurface>}
    </section>
  );
};
