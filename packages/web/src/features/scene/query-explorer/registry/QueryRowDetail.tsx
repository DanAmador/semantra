import { useMemo } from "react";

import type { QueryListItem } from "./useQueryRegistry";

import { useGraphStore } from "@/entities/brain/store";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

/** Read-only, same-query detail. Query dependencies deliberately stay flat. */
export const QueryRowDetail = ({ item }: { item: QueryListItem }) => {
  const brain = useGraphStore((state) => state.brain);
  const selectedNodeIds = useSelectionStore((state) => state.nodes);
  const results = useMemo(() => item.nodeIds.map((id) => {
    if (!brain.graph.hasNode(id)) return { id, label: id };
    const node = brain.graph.getNodeAttributes(id);
    return { id, label: node?.label || id, type: node?.type };
  }), [brain, item.nodeIds]);

  return <section data-query-detail-id={item.id} className="mt-2 text-[11px] text-slate-400">
    <div aria-label="Nodes this query found">
      {results.length === 0 ? <p className="py-5 text-center text-slate-400">No nodes found yet.</p> : <ul className="space-y-px">{results.map(({ id, label, type }) => {
        const selected = selectedNodeIds.has(id);
        return <li key={id}><button type="button" onClick={(event) => selectNode(id, event.metaKey || event.ctrlKey || event.shiftKey ? "add" : "replace")} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors ${selected ? "bg-sky-500/15 text-sky-100" : "text-slate-300 hover:bg-slate-800/70 hover:text-white"}`} title="Click to select · Shift-click to add">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${selected ? "bg-sky-300" : "bg-slate-600"}`} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {type && <span className="max-w-[8rem] truncate text-[10px] text-slate-500">{type}</span>}
        </button></li>;
      })}</ul>}
    </div>
  </section>;
};
