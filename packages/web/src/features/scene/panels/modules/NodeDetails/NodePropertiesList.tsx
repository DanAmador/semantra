import type { NodeDetailRow } from "./nodePropertyTriples";

/**
 * Plain name/value rows for a node's user-facing properties (ui-audit 367).
 * Short pairs sit on one line; long values wrap cleanly onto a second line so narrow
 * panes (300 px) never clip or squish the label.
 */
export const NodePropertiesList = ({
  rows,
  emptyMessage = "No properties for this node.",
}: {
  rows: readonly NodeDetailRow[];
  emptyMessage?: string;
}) => {
  if (rows.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyMessage}</p>;
  }

  return (
    <dl className="divide-y divide-border/40 rounded-xl border bg-muted/5">
      {rows.map((row) => (
        <div
          key={row.id}
          data-value-row=""
          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-xs"
        >
          <dt className="max-w-full text-muted-foreground [overflow-wrap:anywhere]">{row.name}</dt>
          <dd className="min-w-0 text-foreground/90 [overflow-wrap:anywhere]">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
};
