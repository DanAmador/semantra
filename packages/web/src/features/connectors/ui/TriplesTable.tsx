import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowRight, Check, ChevronDown, ChevronRight, Copy, Search, Trash2 } from "lucide-react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { Triple, TripleNodeRef } from "@/entities/query/lib/tripleView";
import { useCopiedFlag } from "@/shared/hooks/useCopiedFlag";
import { cn } from "@/shared/lib/utils";
import { Badge, Button, EmptyState, Input, StatusChip } from "@/shared/ui";

/**
 * Reusable, paginated, text-searchable `Subject → Predicate → Object` triples
 * table. Connector-agnostic: renders the data-only `Triple[]` from `tripleView`
 * and reports navigation through `onNavigate`, never touching the graph itself.
 */
export interface TriplesTableProps {
  triples: Triple[];
  /** Click on a subject/object node → navigate (e.g. inspect/focus that node). */
  onNavigate?: (nodeId: string) => void;
  className?: string;
  emptyMessage?: string;
  /** Single-subject mode: drops the Subject column so a node-scoped view doesn't repeat it every row. */
  hideSubject?: boolean;
  /**
   * Groups rows by subject under a collapsible header instead of repeating the subject on
   * every row. Default `false`. Meaningful only when `hideSubject` is false — a single-subject
   * view (Node Details) has nothing to group, so this is ignored whenever `hideSubject` is true.
   */
  groupBySubject?: boolean;
  /** Enables row selection and bulk-delete affordance. Default `false` is read-only (no checkboxes/action bar). */
  selectable?: boolean;
  /** Called with selected triple ids on confirmed bulk delete; the component itself never deletes. */
  onDeleteSelected?: (tripleIds: string[]) => void;
  /** Scene-membership overlay: node ids spawned in the live scene render a ● (loaded) / ○ (not loaded) dot. */
  loadedNodeIds?: Set<string>;
  /** Click a ○ dot → load that node into the scene. Requires `loadedNodeIds`. */
  onLoadNode?: (nodeId: string) => void;
}

/** Estimated virtual row height (px) used only as the pre-measurement seed. Actual rows range from
 * one-line (~44px) to wrapped multi-line content; TanStack Virtual's `measureElement` corrects each
 * row's real slot after it mounts, so this estimate never has to be an upper bound. */
const ROW_HEIGHT = 64;

/** Lowercased searchable haystack for a triple. */
const tripleHaystack = (t: Triple): string =>
  [
    t.subject.label,
    t.subject.id,
    t.predicate,
    t.object?.label ?? "",
    t.object?.id ?? "",
    t.value ?? "",
  ]
    .join(" ")
    .toLowerCase();

/** A monospace identifier (QID/URI) with a one-click copy affordance. */
const CopyableId = memo(({ id }: { id: string }) => {
  const { copied, copy } = useCopiedFlag({ timeoutMs: 1500 });

  const onCopy = useCallback(() => {
    copy(id);
    toast.success("Identifier copied");
  }, [copy, id]);

  return (
    <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-400">
      <span className="truncate" title={id}>
        {id}
      </span>
      <button
        type="button"
        onClick={onCopy}
        aria-label="Copy identifier"
        className="shrink-0 rounded p-0.5 text-slate-500 transition-colors hover:bg-violet-500/10 hover:text-violet-300"
      >
        {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
      </button>
    </span>
  );
});
CopyableId.displayName = "CopyableId";

/** A node endpoint: bold label (navigable when `onNavigate` is given) + copyable id. */
const NodeEndpoint = memo(
  ({
    node,
    onNavigate,
    loaded,
    onLoad,
  }: {
    node: TripleNodeRef;
    onNavigate?: (id: string) => void;
    /** When defined, render a scene-membership dot (● loaded / ○ not loaded). */
    loaded?: boolean;
    /** Click the ○ dot → load this node into the scene. */
    onLoad?: () => void;
  }) => {
    const navigable = Boolean(onNavigate);
    const handleClick = useCallback(() => onNavigate?.(node.id), [onNavigate, node.id]);
    const handleLoad = useCallback(() => onLoad?.(), [onLoad]);

    return (
      <div className="flex min-w-0 items-start gap-1.5">
        {loaded !== undefined && (
          <button
            type="button"
            onClick={handleLoad}
            disabled={loaded}
            title={loaded ? "In scene" : "Load into scene"}
            aria-label={loaded ? "In scene" : "Load into scene"}
            className={cn(
              "mt-1 size-2.5 shrink-0 rounded-full border transition-colors",
              loaded
                ? "border-violet-400 bg-violet-400"
                : "cursor-pointer border-slate-600 bg-transparent hover:border-violet-400 hover:bg-violet-400/40",
            )}
          />
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {navigable ? (
            <button
              type="button"
              onClick={handleClick}
              className="min-w-0 truncate text-left text-sm font-medium text-slate-100 transition-colors hover:text-violet-300"
              title={node.label}
            >
              {node.label}
            </button>
          ) : (
            <span className="min-w-0 truncate text-sm font-medium text-slate-100" title={node.label}>
              {node.label}
            </span>
          )}
          {node.type ? (
            <Badge
              variant="outline"
              // max-w-24 (96px, Tailwind's spacing scale): most real type badges measured
              // ("mountain" 63px, "volcano" 56px, "human" 52px) render in full; the long tail
              // ("geographical feature" 112px, "structural class of chemical entities" 177px)
              // truncates. Uncapped, that 177px outlier alone exceeded the whole Subject track
              // (see ROW_GRID_FULL below) and bled into Predicate, because this badge is
              // shrink-0 while its sibling label absorbs all flex shrink.
              className="h-4 max-w-24 shrink-0 truncate border-slate-700/60 bg-slate-800/40 px-1 text-[9px] font-medium text-slate-400"
              title={node.type}
            >
              {node.type}
            </Badge>
          ) : null}
        </div>
          <CopyableId id={node.id} />
        </div>
      </div>
    );
  },
);
NodeEndpoint.displayName = "NodeEndpoint";

// NOTE (currently dormant in production): with both SourceTriplesPanel tables now grouped and
// NodeDetailsPanel always passing hideSubject, `columnsHideSubject` resolves true on every
// production surface today, so ROW_GRID_FULL and ROW_GRID_FULL_SEL below never render outside
// tests. That's expected, not a regression — grouping supersedes the repeated Subject column,
// which was the point. They're retained for ungrouped callers, and the derivation below stays as
// the record of the measured widths that produced the 5:9 split.
//
// Subject:Object track ratio is 5:9 (not 1:1) wherever both columns appear together.
// Subject labels are short (a name + a type badge); giving them an equal 1fr share left
// ~300px of dead space before the predicate chip and starved the Object column, which
// carries the long content (values, ids, longer labels). hideSubject templates have no
// Subject column, so their single flexible track stays a plain 1fr.
//
// Ratio derivation at a 1440px window (measured live: the 14 fr-parts below share ~800px
// of flexible space once the fixed Predicate `auto` column and gaps are subtracted, holding
// stable across ratio choices since only the fr split changes, not the fixed columns):
//   - Subject = 5/14 * 800 ≈ 286px, Object = 9/14 * 800 ≈ 514px.
//   - Worst realistic row = a 146px subject label + the 96px-capped type badge + the 6px gap
//     between them + the 16px scene-membership dot and its gap (NodeEndpoint renders that dot
//     whenever loadedNodeIds is supplied, which SourceTriplesPanel does on the "From source"
//     table alongside this same full-width template) = 264px of content, under the 286px track
//     with a ~22px margin — it no longer bleeds into Predicate. The dot is easy to forget in
//     this arithmetic; it is live in production, so it is counted here.
//   - Typical row ("Mount Fuji" style: ~70px label + ~63px badge + 6px gap ≈ 139px content)
//     leaves ≈147px of dead space, versus the 267-360px measured on the original 1:1 split —
//     the actual goal (a large reduction), not a hard 100px/150px line: that line is provably
//     unachievable for every row at once when a single fixed track must also fit a 264px worst
//     case (see the withdrawn 100px bar's own math above). The shortest real rows (e.g. a bare
//     "volcano" label + its badge, ~108px content) land nearer ≈178px of dead space — still a
//     roughly 50-60% cut from baseline, just not under the soft ~150px mark, because no fixed
//     track can be both wide enough for 264px and tight against 108px.
//   - The 138px mono id line (CopyableId) fits the 286px track without truncating.
const ROW_GRID_FULL = "grid-cols-[minmax(0,5fr)_auto_minmax(0,9fr)]";
const ROW_GRID_NO_SUBJECT = "grid-cols-[auto_minmax(0,1fr)]";
const ROW_GRID_FULL_SEL = "grid-cols-[auto_minmax(0,5fr)_auto_minmax(0,9fr)]";
const ROW_GRID_NO_SUBJECT_SEL = "grid-cols-[auto_auto_minmax(0,1fr)]";

/** Column-template class for a triple row/header, keyed on the two layout flags. */
const rowGridClass = (selectable: boolean, hideSubject: boolean): string =>
  selectable
    ? hideSubject
      ? ROW_GRID_NO_SUBJECT_SEL
      : ROW_GRID_FULL_SEL
    : hideSubject
      ? ROW_GRID_NO_SUBJECT
      : ROW_GRID_FULL;

/** Minimal styled checkbox that matches the Atmospheric Obsidian palette. */
const RowCheckbox = memo(
  ({
    checked,
    indeterminate,
    onChange,
    ariaLabel,
  }: {
    checked: boolean;
    indeterminate?: boolean;
    onChange: (next: boolean) => void;
    ariaLabel?: string;
  }) => (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
        checked || indeterminate
          ? "border-violet-500 bg-violet-500/20 text-violet-300"
          : "border-slate-700/60 bg-slate-900/40 text-transparent hover:border-violet-500/60 hover:bg-violet-500/10",
      )}
    >
      {indeterminate ? (
        <span className="block h-0.5 w-2 rounded bg-current" />
      ) : checked ? (
        <Check className="size-2.5" />
      ) : null}
    </button>
  ),
);
RowCheckbox.displayName = "RowCheckbox";

const TripleRow = memo(
  ({
    triple,
    onNavigate,
    hideSubject,
    selectable,
    selected,
    onSelect,
    loadedNodeIds,
    onLoadNode,
  }: {
    triple: Triple;
    onNavigate?: (id: string) => void;
    hideSubject?: boolean;
    selectable?: boolean;
    selected?: boolean;
    onSelect?: (id: string, next: boolean) => void;
    loadedNodeIds?: Set<string>;
    onLoadNode?: (nodeId: string) => void;
  }) => (
    <div
      // A row that ends in a value, not a node: the Obsidian pane stacks it (plugin.css).
      data-value-row={triple.kind === "relation" && triple.object ? undefined : ""}
      className={cn(
        "grid items-center gap-3 px-3 py-2.5",
        rowGridClass(Boolean(selectable), Boolean(hideSubject)),
        "border-b border-slate-800/40 transition-all duration-200",
        "hover:-translate-y-px hover:bg-violet-500/[0.04]",
        selected && "bg-violet-500/[0.06]",
      )}
    >
      {selectable && (
        <RowCheckbox
          checked={selected ?? false}
          onChange={(next) => onSelect?.(triple.id, next)}
          ariaLabel={`Select triple ${triple.id}`}
        />
      )}

      {!hideSubject && (
        <NodeEndpoint
          node={triple.subject}
          onNavigate={onNavigate}
          loaded={loadedNodeIds ? loadedNodeIds.has(triple.subject.id) : undefined}
          onLoad={() => onLoadNode?.(triple.subject.id)}
        />
      )}

      <div className="flex shrink-0 items-center gap-1.5 justify-self-start">
        <StatusChip
          tone="pending"
          className={cn(
            "truncate border-slate-800/60 text-xs font-medium text-violet-300/90",
            // Relations navigate to another node (filled chip); properties hold an inline
            // literal value (outlined only) — the one visible cue distinguishing the two
            // triple kinds now that both share the same title-case predicate label.
            triple.kind === "relation" ? "bg-slate-900/60" : "bg-transparent",
          )}
          title={triple.predicate}
          label={triple.predicate}
        />
        <ArrowRight className="size-3 shrink-0 text-slate-600" />
      </div>

      {triple.kind === "relation" && triple.object ? (
        <NodeEndpoint
          node={triple.object}
          onNavigate={onNavigate}
          loaded={loadedNodeIds ? loadedNodeIds.has(triple.object.id) : undefined}
          onLoad={() => onLoadNode?.(triple.object!.id)}
        />
      ) : (
        <div data-triple-value="" className="flex min-w-0 items-center gap-2">
          {/* Mono is reserved for data literals (design.md); the datatype badge below is a
              label about the value, not the value itself, so it stays sans. */}
          <span className="min-w-0 break-words font-mono text-sm text-slate-300/90" title={triple.value ?? ""}>
            {triple.value}
          </span>
          {triple.valueType ? (
            <Badge
              variant="secondary"
              className="h-4 shrink-0 px-1 text-xs text-slate-400"
              title={triple.valueType}
            >
              {triple.valueType}
            </Badge>
          ) : null}
        </div>
      )}
    </div>
  ),
);
TripleRow.displayName = "TripleRow";

/**
 * Group header row for `groupBySubject` mode: shows the subject once (reusing `NodeEndpoint`,
 * which itself reuses `CopyableId`) plus a triple count and a disclosure control, instead of
 * repeating the subject on every triple row beneath it.
 */
const SubjectHeaderRow = memo(
  ({
    subject,
    count,
    expanded,
    /** Disables the disclosure without hiding it — used while a search is forcing every group
     * expanded, so a click can never silently mutate the stored collapse state (see `toggleGroup`
     * caller in TriplesTable: the disclosure is meaningless mid-search since expansion is forced). */
    disabled,
    onToggle,
    onNavigate,
    loadedNodeIds,
    onLoadNode,
  }: {
    subject: TripleNodeRef;
    count: number;
    expanded: boolean;
    disabled?: boolean;
    onToggle: () => void;
    onNavigate?: (id: string) => void;
    loadedNodeIds?: Set<string>;
    onLoadNode?: (nodeId: string) => void;
  }) => (
    <div className="flex items-center gap-2 border-b border-slate-800/40 bg-slate-900/30 px-3 py-2">
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-expanded={expanded}
        aria-label={`${expanded ? "Collapse" : "Expand"} ${subject.label}`}
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded text-slate-500 transition-colors",
          disabled
            ? "cursor-default opacity-50"
            : "hover:bg-slate-800/60 hover:text-slate-300",
        )}
      >
        {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <NodeEndpoint
          node={subject}
          onNavigate={onNavigate}
          loaded={loadedNodeIds ? loadedNodeIds.has(subject.id) : undefined}
          onLoad={() => onLoadNode?.(subject.id)}
        />
      </div>
      <span
        className="shrink-0 font-mono text-xs text-slate-400"
        aria-label={`${count} ${count === 1 ? "triple" : "triples"}`}
      >
        {count}
      </span>
    </div>
  ),
);
SubjectHeaderRow.displayName = "SubjectHeaderRow";

/** One flattened row the virtualizer drives: either a subject-group header or a triple. Keeping
 * this a single flat list (rather than nesting a per-group scroll container) is what lets
 * `groupBySubject` reuse the existing virtualizer instead of abandoning virtualization — sources
 * can carry thousands of triples across hundreds of subjects. */
type FlatItem =
  | { kind: "header"; key: string; subject: TripleNodeRef; count: number; expanded: boolean }
  | { kind: "triple"; key: string; triple: Triple };

export const TriplesTable = ({
  triples,
  onNavigate,
  className,
  emptyMessage = "No triples to display.",
  hideSubject = false,
  groupBySubject = false,
  selectable = false,
  onDeleteSelected,
  loadedNodeIds,
  onLoadNode,
}: TriplesTableProps) => {
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  /** Two-step delete confirm gate. */
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  /** Group collapse state, keyed by subject id. Absence = expanded (the default). Local and
   * independent of search, so a search doesn't clobber the user's own collapse choices. */
  const [collapsedSubjects, setCollapsedSubjects] = useState<Set<string>>(new Set());

  // hideSubject (single-subject views like Node Details) has nothing to group — ignore the flag.
  const groupingActive = groupBySubject && !hideSubject;
  // Whether the Subject column/track disappears — either the caller's own hideSubject, or
  // grouping absorbing it into the group header instead of repeating it per row.
  const columnsHideSubject = hideSubject || groupingActive;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return triples;
    return triples.filter((t) => tripleHaystack(t).includes(q));
  }, [triples, query]);

  const searching = query.trim().length > 0;

  /** Filtered triples grouped by subject, in first-appearance order. Built from `filtered` so a
   * search-narrowed set only ever produces groups that still have surviving triples. */
  const groups = useMemo(() => {
    if (!groupingActive) return null;
    const bySubject = new Map<string, { subject: TripleNodeRef; triples: Triple[] }>();
    for (const t of filtered) {
      let group = bySubject.get(t.subject.id);
      if (!group) {
        group = { subject: t.subject, triples: [] };
        bySubject.set(t.subject.id, group);
      }
      group.triples.push(t);
    }
    return Array.from(bySubject.values());
  }, [groupingActive, filtered]);

  const toggleGroup = useCallback((subjectId: string) => {
    setCollapsedSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(subjectId)) next.delete(subjectId);
      else next.add(subjectId);
      return next;
    });
  }, []);

  // The single flat list the virtualizer drives — see the FlatItem doc comment above for why
  // this stays one list instead of a nested per-group scroll container. Ungrouped mode is a
  // 1:1 map over `filtered`, identical to pre-grouping behavior.
  const flatItems = useMemo<FlatItem[]>(() => {
    if (!groupingActive || !groups) {
      return filtered.map((t) => ({ kind: "triple", key: t.id, triple: t }));
    }
    const items: FlatItem[] = [];
    for (const group of groups) {
      // While searching, every surviving group renders expanded regardless of collapse state,
      // so matches are never hidden behind a collapsed header; clearing the search restores it.
      const expanded = searching || !collapsedSubjects.has(group.subject.id);
      items.push({
        kind: "header",
        key: `subject:${group.subject.id}`,
        subject: group.subject,
        count: group.triples.length,
        expanded,
      });
      if (expanded) {
        for (const t of group.triples) {
          items.push({ kind: "triple", key: t.id, triple: t });
        }
      }
    }
    return items;
  }, [groupingActive, groups, filtered, searching, collapsedSubjects]);

  // Only rows overlapping the scroll viewport (plus overscan) mount, keeping a
  // bounded DOM for sources with thousands of triples.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's useVirtualizer returns functions the React Compiler can't memoize; a known library limitation, not a defect.
  const rowVirtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    // Stable identity key (not the default index-keyed cache): collapsing a group removes N
    // items and shifts every later index, so an index-keyed measurement cache would hand a
    // ~40px header's cached size to a triple row's index (and vice versa) for every offscreen
    // row until it happens to scroll through and remeasure. Keying off FlatItem's own `key`
    // keeps each row's measured height attached to that row, not to a slot number that moves
    // under it. Reads the current `flatItems` closure (recreated every render) so it never
    // pins a stale list.
    getItemKey: (index) => flatItems[index]?.key ?? index,
    overscan: 6,
  });

  const allRowIds = useMemo(() => filtered.map((t) => t.id), [filtered]);
  const allSelected =
    allRowIds.length > 0 && allRowIds.every((id) => selectedIds.has(id));
  const someSelected = allRowIds.some((id) => selectedIds.has(id));

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        allRowIds.forEach((id) => next.delete(id));
      } else {
        allRowIds.forEach((id) => next.add(id));
      }
      return next;
    });
    setDeleteConfirm(false);
  }, [allSelected, allRowIds]);

  const handleSelect = useCallback((id: string, next: boolean) => {
    setSelectedIds((prev) => {
      const s = new Set(prev);
      next ? s.add(id) : s.delete(id);
      return s;
    });
    setDeleteConfirm(false);
  }, []);

  const handleDeleteClick = useCallback(() => {
    if (!deleteConfirm) {
      setDeleteConfirm(true);
      return;
    }
    onDeleteSelected?.(Array.from(selectedIds));
    setSelectedIds(new Set());
    setDeleteConfirm(false);
  }, [deleteConfirm, onDeleteSelected, selectedIds]);

  const handleDeleteCancel = useCallback(() => setDeleteConfirm(false), []);

  const onQueryChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
  }, []);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-slate-800/60 bg-slate-950/60 backdrop-blur-md",
        className,
      )}
    >
      {/* Search header */}
      <div className="flex items-center gap-2 border-b border-slate-800/60 bg-slate-900/40 px-3 py-2">
        <Search className="size-3.5 shrink-0 text-slate-500" />
        <Input
          value={query}
          onChange={onQueryChange}
          placeholder="Search subjects, predicates, objects…"
          className="h-7 border-0 bg-transparent px-0 text-sm text-slate-200 placeholder:text-slate-600 focus-visible:ring-0"
        />
        <span className="shrink-0 font-mono text-[10px] text-slate-500">
          {filtered.length}
        </span>
      </div>

      {/* Bulk-action bar — only visible when selectable and rows are selected */}
      {selectable && selectedIds.size > 0 && (
        <div className="flex items-center gap-2 border-b border-slate-800/60 bg-slate-900/60 px-3 py-1.5">
          <span className="flex-1 font-mono text-[11px] text-slate-400">
            {selectedIds.size} selected
          </span>
          {deleteConfirm ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px] text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                onClick={handleDeleteCancel}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[11px] text-red-400 hover:bg-red-500/10 hover:text-red-300"
                onClick={handleDeleteClick}
              >
                <Trash2 className="size-3" />
                Confirm delete ({selectedIds.size})
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-[11px] text-slate-400 hover:bg-red-500/10 hover:text-red-300"
              onClick={handleDeleteClick}
            >
              <Trash2 className="size-3" />
              Delete
            </Button>
          )}
        </div>
      )}

      {/* Column header */}
      <div
        className={cn(
          // text-slate-400, not 500: needed for 4.5:1 contrast at this 10px size.
          "grid gap-3 border-b border-slate-800/60 bg-slate-900/20 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400",
          rowGridClass(Boolean(selectable), columnsHideSubject),
        )}
      >
        {selectable && (
          <RowCheckbox
            checked={allSelected}
            indeterminate={!allSelected && someSelected}
            onChange={toggleSelectAll}
            ariaLabel="Select all"
          />
        )}
        {!columnsHideSubject && <span>Subject</span>}
        <span className="justify-self-start">Predicate</span>
        <span>{hideSubject ? "Value" : "Object"}</span>
      </div>

      {/* Rows — virtualized: only viewport-overlapping rows mount */}
      {filtered.length > 0 ? (
        <div ref={scrollRef} className="min-h-0 max-h-[60vh] overflow-y-auto">
          {/* Spacer sized to the full set gives the scrollbar its real range;
              each mounted row is absolutely positioned into its slot. */}
          <div style={{ height: rowVirtualizer.getTotalSize(), position: "relative" }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const item = flatItems[virtualRow.index];
              return (
                <div
                  key={item.key}
                  ref={rowVirtualizer.measureElement}
                  data-index={virtualRow.index}
                  data-testid="triples-vrow"
                  data-row-kind={item.kind}
                  className="absolute inset-x-0 top-0"
                  style={{
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {item.kind === "header" ? (
                    <SubjectHeaderRow
                      subject={item.subject}
                      count={item.count}
                      expanded={item.expanded}
                      disabled={searching}
                      // Belt-and-suspenders alongside the native `disabled` attribute: even if a
                      // click somehow reaches this handler while searching, it must not mutate
                      // the stored collapse set — that set only reflects the user's own choices,
                      // never the search-forced expansion (requirement 6).
                      onToggle={() => {
                        if (!searching) toggleGroup(item.subject.id);
                      }}
                      onNavigate={onNavigate}
                      loadedNodeIds={loadedNodeIds}
                      onLoadNode={onLoadNode}
                    />
                  ) : (
                    <TripleRow
                      triple={item.triple}
                      onNavigate={onNavigate}
                      hideSubject={columnsHideSubject}
                      selectable={selectable}
                      selected={selectedIds.has(item.triple.id)}
                      onSelect={handleSelect}
                      loadedNodeIds={loadedNodeIds}
                      onLoadNode={onLoadNode}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <EmptyState
          variant="inline"
          title={query.trim() ? "No triples match your search." : emptyMessage}
        />
      )}
    </div>
  );
};
