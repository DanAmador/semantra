import { ArrowUpRight, Layers, ListVideo, type LucideIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { Link } from "react-router-dom";

import type { OverviewFigures } from "./overviewModel";
import { showQueriesInScene, showTimelineInScene } from "./sceneReturn";

import { fillMessage, fillPlural, type PluralMessage } from "@/features/datasets/drawer/datasetsCopy";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { cn } from "@/shared/lib/utils";

const COPY = WORKSPACE_COPY.figures;

const plurals = new Intl.PluralRules("en-US");
/** The word for a count, without the count: "Query" for 1, "Queries" for 5. */
const wordFor = (message: PluralMessage, count: number): string => message[plurals.select(count)] ?? message.other;

const CELL = "flex min-w-0 flex-col gap-0.5 bg-card px-4 py-3.5 sm:px-5 sm:py-4";
const FIGURE = "font-serif text-3xl leading-none text-foreground";
const WORD = "text-sm font-medium text-foreground";
const UNDER = "text-caption text-muted-foreground";

const Figure = ({ count, word, under }: { count: number; word: string; under: string }) => (
  <li className={CELL}>
    <span className={FIGURE}>{count.toLocaleString("en-US")}</span>
    <span className={WORD}>{word}</span>
    <span className={UNDER}>{under}</span>
  </li>
);

/** A count that is also the way back to the Scene, with the panel it counts open there. */
const FigureLink = ({
  count,
  word,
  icon: Icon,
  onOpen,
  figure,
}: {
  count: number;
  word: string;
  icon: LucideIcon;
  onOpen: (event: MouseEvent) => void;
  figure: "queries" | "timelines";
}) => (
  <li className="flex min-w-0 bg-card">
    <Link
      to={useScenePath()}
      onClick={onOpen}
      data-figure-link={figure}
      className={cn(
        CELL,
        "group/cell flex-1 bg-transparent transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
    >
      <span className={FIGURE}>{count.toLocaleString("en-US")}</span>
      <span className={cn(WORD, "inline-flex items-center gap-1.5")}>
        <Icon aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
        {word}
      </span>
      <span className={cn(UNDER, "inline-flex items-center gap-1 group-hover/cell:text-foreground")}>
        {COPY.openInScene}
        <ArrowUpRight aria-hidden="true" className="h-3 w-3" />
      </span>
    </Link>
  </li>
);

/**
 * The overview's strip of four figures (#204): Datasets, nodes in the Scene, Queries and
 * Timelines. Queries and Timelines are only counts here (#203 ruling 4): each goes back to the
 * Scene with its panel open, and neither is ever listed on the page.
 */
export const SummaryStrip = ({ figures }: { figures: OverviewFigures }) => (
  <ul
    aria-label={COPY.label}
    data-summary-strip=""
    className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow sm:grid-cols-4"
  >
    <Figure
      count={figures.datasets}
      word={wordFor(COPY.datasets, figures.datasets)}
      under={fillMessage(figures.hidden > 0 ? COPY.importedLiveHidden : COPY.importedAndLive, {
        imported: figures.imported,
        live: figures.live,
        hidden: figures.hidden,
      })}
    />
    <Figure
      count={figures.nodes}
      word={wordFor(COPY.nodes, figures.nodes)}
      under={fillPlural(COPY.links, figures.links)}
    />
    <FigureLink
      figure="queries"
      count={figures.queries}
      word={wordFor(COPY.queries, figures.queries)}
      icon={Layers}
      onOpen={showQueriesInScene}
    />
    <FigureLink
      figure="timelines"
      count={figures.timelines}
      word={wordFor(COPY.timelines, figures.timelines)}
      icon={ListVideo}
      onOpen={showTimelineInScene}
    />
  </ul>
);
