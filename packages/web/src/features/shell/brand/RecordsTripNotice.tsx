import { X } from "lucide-react";
import { useEffect, type MouseEvent } from "react";
import { Link } from "react-router-dom";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { RECORDS_COPY } from "@/features/datasets/records/recordsCopy";
import {
  endRecordsTrip,
  returnFromRecordsTrip,
  useRecordsTripStore,
  type RecordsTrip,
} from "@/features/datasets/records/recordsTrip";
import { useRowSceneStatus } from "@/features/datasets/records/showInScene";
import { useSelectedEdgeKeys, useSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { isPlainClick } from "@/features/shell/workbench/focusInScene";
import { cn } from "@/shared/lib/utils";
import { IconButton } from "@/shared/ui";

/** On the notice itself: where focus goes once the Scene shows the row (`RecordsPart`). */
export const RECORDS_TRIP_NOTICE = "[data-records-trip]";

/** What the notice says: the row on its way, the row shown and where it came from, or why it is not. */
const tripWords = ({ row, table, dataset, outcome }: RecordsTrip): string => {
  if (outcome === null) {
    return row.ends
      ? fillMessage(RECORDS_COPY.tripShowingLink, { from: row.ends.from.name, to: row.ends.to.name })
      : fillMessage(RECORDS_COPY.tripShowing, { name: row.name });
  }
  if (!outcome.shown) return outcome.why;
  return row.ends
    ? fillMessage(RECORDS_COPY.tripShownLink, { from: row.ends.from.name, to: row.ends.to.name, table, dataset })
    : fillMessage(RECORDS_COPY.tripShown, { name: row.name, table, dataset });
};

/**
 * Whether the selection the notice describes still holds: the row's node (or its link) selected,
 * shown in the Scene, and its Dataset there. While the row is on its way nothing is selected yet,
 * and it holds.
 */
const useTripHolds = (trip: RecordsTrip | null): boolean => {
  const selectedNodes = useSelectedNodeIds(trip !== null);
  const selectedEdges = useSelectedEdgeKeys(trip !== null);
  const status = useRowSceneStatus(trip?.outcome?.shown ? trip.row : undefined, trip?.sourceId ?? "");
  if (!trip || !trip.outcome?.shown) return true;
  const selected = trip.row.ends ? selectedEdges.has(trip.row.id) : selectedNodes.has(trip.row.id);
  return selected && status?.kind === "shown";
};

/**
 * Under the Scene card, in its notice slot (#205): a row of a Dataset's page was shown in the
 * Scene. It says what is selected and framed and which table it came from, and offers "Back to its
 * records", the page on the same table and search with the row still marked. It lasts while that
 * selection does: another node selected, the selection cleared, the node hidden or its Dataset
 * hidden or removed, and the trip is over, for good. A row that could not be shown is said once,
 * until the Scene is left. Dismissed with its cross, and over once the page is open again.
 */
export const RecordsTripNotice = () => {
  const trip = useRecordsTripStore((state) => state.trip);
  const sceneVisible = useSceneSessionStore((state) => state.sceneVisible);
  const holds = useTripHolds(trip);
  const failed = trip?.outcome != null && !trip.outcome.shown;

  useEffect(() => {
    if (!trip || trip.returning) return;
    if (!holds || (failed && !sceneVisible)) endRecordsTrip();
  }, [trip, holds, failed, sceneVisible]);

  if (!trip || !sceneVisible || !holds || trip.returning) return null;

  // Only a plain click goes back in this tab; one that opens the page elsewhere leaves the trip here.
  const onBack = (event: MouseEvent) => {
    if (isPlainClick(event)) returnFromRecordsTrip();
  };

  return (
    <div
      role="status"
      data-records-trip=""
      className="pointer-events-auto flex w-[19rem] max-w-full items-start gap-2 rounded-xl border border-border bg-card/95 py-2 pl-3 pr-1.5 text-caption leading-snug text-foreground shadow-lg backdrop-blur-sm"
    >
      <span
        aria-hidden="true"
        // The signal marks the selection it made; a row that could not be shown selected nothing.
        className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", failed ? "border border-ring" : "bg-ring")}
      />
      <p className="min-w-0 flex-1">
        {tripWords(trip)}{" "}
        <Link
          to={trip.backTo}
          onClick={onBack}
          className="rounded-sm font-medium underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {RECORDS_COPY.backToRecords}
        </Link>
      </p>
      <IconButton
        icon={X}
        label={RECORDS_COPY.dismissTrip}
        title=""
        size="sm"
        onClick={endRecordsTrip}
        className="text-muted-foreground hover:bg-accent hover:text-foreground"
      />
    </div>
  );
};
