import { FileJson, Globe } from "lucide-react";
import { Link } from "react-router-dom";

import { CONNECTORS_COPY } from "./connectorsCopy";
import { connectorPageHref, connectorPageId, pageCapabilities } from "./connectorsPageModel";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { CapabilityChips } from "@/features/datasets/library/CapabilityList";
import { EntryBadge } from "@/features/datasets/library/EntryBadge";
import { LIBRARY_COPY } from "@/features/datasets/library/libraryCopy";
import {
  entryBlueprint,
  entryReads,
  entryTakes,
  entryTools,
  type LibraryEntry,
} from "@/features/datasets/library/libraryEntries";
import { BlueprintPreview } from "@/features/datasets/mapping/BlueprintPreview";

/** The card's face: its Blueprint, this tall in px. */
const FACE_HEIGHT = 200;

/**
 * One Connector as a card whose face is its Blueprint (#201; the library prototype's variant C):
 * drawn from its summary with nothing loaded, tagged Sample for a Connector that fetches. Under it
 * its name and badge, what it takes in a line, and its Capabilities as chips. The whole card goes
 * to the Connector's page; its name is the link.
 */
export const ConnectorCard = ({ entry }: { entry: LibraryEntry }) => {
  const blueprint = entryBlueprint(entry);
  const Icon = entryReads(entry) ? FileJson : Globe;
  return (
    <li
      data-connector-card={connectorPageId(entry)}
      data-locked={entry.type === "connector" && entry.locked ? "true" : undefined}
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm transition-colors hover:border-foreground/30"
    >
      <div className="relative border-b border-border bg-muted/40 p-2">
        {blueprint ? (
          <BlueprintPreview summary={blueprint.summary} height={FACE_HEIGHT} caption={null} labels={false} />
        ) : (
          <p
            style={{ height: FACE_HEIGHT }}
            className="flex items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-[12.5px] leading-snug text-muted-foreground"
          >
            {LIBRARY_COPY.noBlueprint}
          </p>
        )}
        {blueprint?.sample ? (
          <span
            data-blueprint-tag=""
            className="absolute left-3.5 top-3.5 rounded-full border border-dashed border-input bg-card px-1.5 text-[10.5px] leading-4 text-muted-foreground"
          >
            {CONNECTORS_COPY.sample}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5 p-4">
        <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            to={connectorPageHref(entry)}
            // The name is the link, and its hit area is the whole card.
            className="min-w-0 break-words rounded-sm font-serif text-xl leading-tight text-foreground after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {entry.name}
          </Link>
          <EntryBadge entry={entry} />
        </h3>
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0">{entryTakes(entry).takes}</span>
        </p>
        <CapabilityChips
          label={fillMessage(LIBRARY_COPY.canDoOf, { name: entry.name })}
          capabilities={pageCapabilities(entry)}
          tools={entryTools(entry)}
          className="mt-1"
        />
      </div>
    </li>
  );
};
