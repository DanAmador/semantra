import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type { NodeDetailRow } from "./nodePropertyTriples";

import { useCopiedFlag } from "@/shared/hooks/useCopiedFlag";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/primitives/collapsible";

const IdRow = ({ row }: { row: NodeDetailRow }) => {
  const { copied, copy } = useCopiedFlag({ timeoutMs: 1500 });

  const handleCopy = () => {
    copy(row.value);
    toast.success(`${row.name} copied`);
  };

  return (
    <div className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
      <div className="min-w-0 flex-1 space-y-0.5">
        <dt className="text-muted-foreground [overflow-wrap:anywhere]">{row.name}</dt>
        <dd className="break-all font-mono text-foreground/90">{row.value}</dd>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ${row.name}`}
        title={`Copy ${row.name}`}
        className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {copied ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      </button>
    </div>
  );
};

/**
 * Closed-by-default disclosure at the foot of the Inspector holding the node's own id and any
 * internal/bookkeeping fields the app keeps on it, each with a one-click copy button (ui-audit 367).
 */
export const NodeIdsSection = ({ rows }: { rows: readonly NodeDetailRow[] }) => {
  const [open, setOpen] = useState(false);

  if (rows.length === 0) return null;

  return (
    <section aria-label="Ids" className="border-t border-border/40 pt-3">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            aria-label="Ids"
            className="flex w-full items-center gap-2 rounded-md py-1 text-left text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {open ? (
              <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>Ids</span>
            <span className="ml-auto font-mono text-2xs font-normal" aria-hidden="true">
              {rows.length}
            </span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <dl className="divide-y divide-border/40 rounded-xl border bg-muted/5">
            {rows.map((row) => (
              <IdRow key={row.id} row={row} />
            ))}
          </dl>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
};
