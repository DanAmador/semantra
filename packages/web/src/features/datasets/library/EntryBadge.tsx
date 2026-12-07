import { BadgeCheck, Lock } from "lucide-react";

import { LIBRARY_COPY } from "./libraryCopy";
import type { LibraryEntry } from "./libraryEntries";

import { cn } from "@/shared/lib/utils";

const BADGE =
  "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border px-1.5 font-sans text-xs font-medium leading-none";

/**
 * What kind of Connector an entry is: Official, Private, or Pro (with a lock while it cannot be
 * used). One of Your mappings carries none.
 */
export const EntryBadge = ({ entry }: { entry: LibraryEntry }) => {
  if (entry.type === "mapping") return null;
  if (entry.group === "official") {
    return (
      <span data-entry-badge="official" className={cn(BADGE, "border-border text-foreground")}>
        <BadgeCheck aria-hidden="true" className="h-3 w-3" /> {LIBRARY_COPY.badgeOfficial}
      </span>
    );
  }
  if (entry.group === "private") {
    return (
      <span data-entry-badge="private" className={cn(BADGE, "border-dashed border-input text-muted-foreground")}>
        {LIBRARY_COPY.badgePrivate}
      </span>
    );
  }
  return (
    <span
      data-entry-badge="pro"
      className={cn(
        BADGE,
        entry.locked ? "border-border bg-muted text-muted-foreground" : "border-transparent bg-secondary text-foreground",
      )}
    >
      {entry.locked ? <Lock aria-hidden="true" className="h-2.5 w-2.5" /> : null} {LIBRARY_COPY.badgePro}
      {entry.locked ? <span className="sr-only">, {LIBRARY_COPY.badgeLocked}</span> : null}
    </span>
  );
};
