import { Trash2, Type } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";

import { QueryDefinitionEditor } from "./QueryDefinitionEditor";
import { deleteQueryRow, setRowEnabled } from "./queryRowCommands";
import { QueryRowDetail } from "./QueryRowDetail";
import { isNeverRunEngineRow, laneWord, rowDisplayLabel } from "./queryRowGlyph";
import { RowToggleIcon, StatusPip } from "./registryComponents";
import { isRowLabelActive, toggleRowLabel } from "./rowLabelCommands";
import type { QueryListItem } from "./useQueryRegistry";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { SemanticSinkEditor } from "@/features/scene/ui/SemanticSinkEditor";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import { Button } from "@/shared/ui";

interface QueryRowProps {
  item: QueryListItem;
  derived?: readonly QueryListItem[];
  /** Set when this row sits in a Query folder. */
  queryFolderId?: string;
  highlighted?: boolean;
  onHoverChange?: (id: string | null) => void;
  onPreviewEnter?: (item: QueryListItem) => void;
  onPreviewLeave?: () => void;
  onInspect?: (item: QueryListItem) => void;
}

/** A logical row can reveal its own editor, never a nested query hierarchy. */
export const QueryRow = memo(({ item, derived = [], queryFolderId, highlighted, onHoverChange, onPreviewEnter, onPreviewLeave, onInspect }: QueryRowProps) => {
  const [editing, setEditing] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const clickTimer = useRef<ReturnType<typeof setTimeout>>();
  const query = useNamedQueryStore((state) => state.queries.find((candidate) => candidate.id === item.id));
  const labelsVisible = isRowLabelActive(item, useNamedQueryStore((state) => state.queries));
  useEffect(() => () => {
    if (clickTimer.current) clearTimeout(clickTimer.current);
  }, []);
  const secondary = item.summary === "No route on the graph"
    ? item.summary
    : item.type === "appearance"
      ? `${laneWord(item.badge)} · ${item.summary || "resolved target"}`
      : item.summary || (item.handle ? `@${item.handle}` : laneWord(item.badge));
  // PG5: a never-run selection/system row's summary is just a "0 nodes"-shaped restatement
  // of the same engine leak the status badge suppresses (see `isNeverRunEngineRow`); once it
  // resolves anything it renders exactly as before.
  const neverRun = isNeverRunEngineRow(item);

  const isSemanticSink = query?.producer.kind === "sink" && query.action === "attract";

  return <article data-query-row-id={item.id} className={`group min-w-0 rounded-md border px-2 py-1.5 hover:border-slate-700 hover:bg-slate-800/40 ${highlighted ? "border-violet-500/60 bg-violet-500/10" : "border-transparent"}`} onMouseEnter={() => { onPreviewEnter?.(item); onHoverChange?.(item.id); }} onMouseLeave={() => { onPreviewLeave?.(); onHoverChange?.(null); }}>
    <div className="flex min-w-0 items-center gap-2"><RowToggleIcon item={item} onToggle={(enabled) => setRowEnabled(item, enabled)} />
    <button type="button" onClick={() => { clickTimer.current = setTimeout(() => { if (onInspect) onInspect(item); else setDetailOpen((value) => !value); }, 180); }} onDoubleClick={() => { if (clickTimer.current) clearTimeout(clickTimer.current); setDetailOpen(false); setEditing(true); }} className="min-w-0 flex-1 text-left" aria-label={`Edit ${item.label}`} aria-description="Single-click for details; double-click to edit" aria-expanded={editing || detailOpen}>
      {/* 12px / slate-400 on both lines. The previous 9px slate-600 badges measured
          1.89:1 and the 10px slate-500 subtitle 3.08:1, both under the 4.5:1 floor
          (WCAG 1.4.3); 9 and 10 are also off the ratified type scale. */}
      <div className="flex min-w-0 items-center gap-1.5"><span className="truncate text-xs text-slate-200">{rowDisplayLabel(item)}</span>{queryFolderId && <span className="text-[12px] text-slate-400">in folder</span>}{derived.length > 0 && <span className="text-[12px] text-slate-400">+{derived.length}</span>}</div>
      {!neverRun && <p className="truncate font-mono text-[12px] text-slate-400">{secondary}</p>}
    </button>
    <div className="flex shrink-0 items-center gap-1 text-[12px]"><StatusPip item={item} /><div className="invisible flex items-center gap-0.5 group-hover:visible group-focus-within:visible"><Button size="sm" variant="ghost" className={labelsVisible ? "h-6 w-6 p-0 text-emerald-400" : "h-6 w-6 p-0 text-slate-500 hover:text-emerald-400"} onClick={() => toggleRowLabel(item)} aria-pressed={labelsVisible} aria-label={labelsVisible ? "Hide labels for this query's nodes" : "Show labels for this query's nodes"}><Type className="h-3 w-3" /></Button><Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-slate-500 hover:text-rose-300" onClick={() => deleteQueryRow(item)} aria-label={`Delete ${item.label}`}><Trash2 className="h-3 w-3" /></Button></div></div>
    </div>
    {item.fetchOffer && (
      <div className="mt-1 pl-6">
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-xs"
          onClick={(e) => {
            e.stopPropagation();
            void runQueryCommand(item.fetchOffer!.command, { sourceId: item.fetchOffer!.sourceId });
          }}
        >
          {item.fetchOffer.label}
        </Button>
      </div>
    )}
    {editing ? <div className="mt-2 border-t border-slate-800/80 pt-2" data-query-editor-id={item.id}>{isSemanticSink ? <SemanticSinkEditor targetId={item.id} showHeader={false} compact onClose={() => setEditing(false)} /> : <QueryDefinitionEditor item={item} />}</div> : detailOpen ? <QueryRowDetail item={item} /> : null}
  </article>;
});

QueryRow.displayName = "QueryRow";
