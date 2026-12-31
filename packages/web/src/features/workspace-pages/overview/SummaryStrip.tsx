import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { OverviewFigures } from "./overviewModel";
import { showQueriesInScene, showTimelineInScene } from "./sceneReturn";

import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { PHONE_TAP_44 } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";

const COPY = WORKSPACE_COPY.figures;

const LINK_CLASS = cn(
  PHONE_TAP_44,
  "inline-flex items-center gap-0.5 rounded-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
);

interface SummaryItem {
  key: string;
  content: ReactNode;
}

/**
 * The overview's one-line summary: non-zero counts only (Datasets, nodes, links, Queries and
 * Timelines), keeping Queries and Timelines as links that open their Panel in the Scene.
 */
export const SummaryStrip = ({ figures }: { figures: OverviewFigures }) => {
  const scenePath = useScenePath();
  const items: SummaryItem[] = [];

  if (figures.datasets > 0) {
    const label = fillPlural(COPY.datasets, figures.datasets);
    const hidden = figures.hidden > 0 ? ` (${fillMessage(COPY.hidden, { count: figures.hidden })})` : "";
    items.push({ key: "datasets", content: `${label}${hidden}` });
  }
  if (figures.nodes > 0) {
    items.push({ key: "nodes", content: fillPlural(COPY.nodes, figures.nodes) });
  }
  if (figures.links > 0) {
    items.push({ key: "links", content: fillPlural(COPY.links, figures.links) });
  }
  if (figures.queries > 0) {
    items.push({
      key: "queries",
      content: (
        <Link
          to={scenePath}
          onClick={showQueriesInScene}
          data-figure-link="queries"
          title={COPY.openInScene}
          className={LINK_CLASS}
        >
          {fillPlural(COPY.queries, figures.queries)}
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
        </Link>
      ),
    });
  }
  if (figures.timelines > 0) {
    items.push({
      key: "timelines",
      content: (
        <Link
          to={scenePath}
          onClick={showTimelineInScene}
          data-figure-link="timelines"
          title={COPY.openInScene}
          className={LINK_CLASS}
        >
          {fillPlural(COPY.timelines, figures.timelines)}
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
        </Link>
      ),
    });
  }

  if (items.length === 0) return null;

  return (
    <ul
      aria-label={COPY.label}
      data-summary-strip=""
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"
    >
      {items.map((item, index) => (
        <li
          key={item.key}
          className={cn(
            "inline-flex items-center",
            index > 0 && "before:mr-2 before:select-none before:text-muted-foreground/60 before:content-['·']",
          )}
        >
          {item.content}
        </li>
      ))}
    </ul>
  );
};
