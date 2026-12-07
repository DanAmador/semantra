import type { ReactNode } from "react";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import type { SemanticQueryResultRow } from "@/entities/query/model/semanticQuery";
import {
  getNodeTypeColor,
  useGraphVisualStyleStore,
} from "@/features/scene/graph/style/graphVisualStyleStore";
import { cn } from "@/shared/lib/utils";
import {
  Badge,
  ScrollArea,
  SliderField,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui";

export const SemanticResultTable = ({
  rows,
  threshold01,
  onThresholdChange,
  title = "Semantic matches",
  subtitle,
  actions,
  maxRows = 12,
  sceneOnly = false,
  showProject = true,
}: {
  rows: SemanticQueryResultRow[];
  threshold01?: number;
  onThresholdChange?: (value: number[]) => void;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  maxRows?: number;
  sceneOnly?: boolean;
  showProject?: boolean;
}) => {
  const typeColors = useGraphVisualStyleStore((state) => state.typeColors);
  const setPreview = useOntologyPreviewStore((state) => state.setPreview);
  const clearPreview = useOntologyPreviewStore((state) => state.clearPreview);
  const visibleRows = (sceneOnly ? rows.filter((row) => row.inScene) : rows).slice(
    0,
    maxRows,
  );

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-card/60 p-2 text-card-foreground">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-foreground">
            {title}
          </div>
          {subtitle && (
            <div className="truncate text-[10px] text-muted-foreground">
              {subtitle}
            </div>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>

      {threshold01 != null && onThresholdChange && (
        <SliderField
          label="Threshold"
          value={threshold01}
          min={0}
          max={1}
          step={0.01}
          formatValue={(value) => `${(value * 100).toFixed(0)}%`}
          onValueChange={onThresholdChange}
        />
      )}

      {visibleRows.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-2 py-4 text-center text-[11px] text-muted-foreground">
          No semantic matches yet.
        </div>
      ) : (
        <ScrollArea className="h-64 rounded-md border border-border">
          <Table className="table-fixed text-[10px]">
            <TableHeader className="sticky top-0 bg-card">
              <TableRow>
                <TableHead className="h-7 w-8 px-1.5 py-1">#</TableHead>
                <TableHead className="h-7 px-1.5 py-1">Node</TableHead>
                <TableHead className="h-7 w-14 px-1.5 py-1 text-right">
                  Score
                </TableHead>
                <TableHead className="h-7 w-14 px-1.5 py-1">Scene</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => (
                <TableRow
                  key={`${row.sourceId}:${row.nodeId}`}
                  className={cn(!row.passesThreshold && "text-muted-foreground")}
                  onMouseEnter={() => setPreview(row.nodeId, null)}
                  onMouseLeave={clearPreview}
                >
                  <TableCell className="px-1.5 py-1 tabular-nums">
                    {row.rank}
                  </TableCell>
                  <TableCell className="min-w-0 px-1.5 py-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="size-2 shrink-0 rounded-full border border-border"
                        style={{
                          backgroundColor: row.type
                            ? typeColors[row.type] ?? getNodeTypeColor(row.type)
                            : "hsl(var(--muted-foreground))",
                        }}
                      />
                      <span className="truncate">{row.label ?? row.nodeId}</span>
                    </div>
                    <div className="truncate text-[9px] text-muted-foreground">
                      {row.type ?? "unknown"}
                      {showProject
                        ? ` · ${row.sourceName ?? row.sourceId}`
                        : ""}
                    </div>
                  </TableCell>
                  <TableCell className="px-1.5 py-1 text-right tabular-nums">
                    {row.score.toFixed(3)}
                  </TableCell>
                  <TableCell className="px-1.5 py-1">
                    <Badge variant={row.inScene ? "secondary" : "outline"}>
                      {row.inScene ? "in" : "new"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ScrollArea>
      )}
    </div>
  );
};
