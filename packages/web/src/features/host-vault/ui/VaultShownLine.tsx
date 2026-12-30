import { Pin, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useHostVaultReady, presentHostVaultDatasetId } from "../hostVaultSync";
import { followedNote, isVaultFolder, shownLine, vaultShown } from "../vaultShown";
import { showWholeVault } from "../wholeVault";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { getHost, useHostValue } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { Button } from "@/shared/ui";

/** How high above the app's bottom the line ends, in px, on the app's root: the plugin's toasts stand there. */
const CLEARANCE = "--semantra-shown-clearance";
/** On the app's root while the line is on screen, for the same rule. */
const SHOWN_ATTR = "data-vault-line-shown";

/**
 * Keeps that height while the line is on screen. What stands under the line and beside it differs with
 * the pane, so it is read from the screen: again whenever one of the Scene's zones changes its size.
 */
const useClearance = () => {
  const [line, setLine] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = line?.closest<HTMLElement>(".semantra-root");
    if (!line || !root) return;
    root.setAttribute(SHOWN_ATTR, "");
    return () => root.removeAttribute(SHOWN_ATTR);
  }, [line]);
  useEffect(() => {
    const root = line?.closest<HTMLElement>(".semantra-root");
    const zones = line?.closest("[data-scene-zones]");
    if (!line || !root || !zones || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => {
      root.style.setProperty(CLEARANCE, `${root.getBoundingClientRect().bottom - line.getBoundingClientRect().top}px`);
    });
    for (const element of [zones, ...zones.querySelectorAll("[data-scene-zone]")]) sizes.observe(element);
    return () => {
      sizes.disconnect();
      root.style.removeProperty(CLEARANCE);
    };
  }, [line]);
  return setLine;
};

/**
 * What the plugin's pane shows, in one line, with a cross back to the whole vault (ticket 318). Gone
 * with the whole vault drawn, and with nothing drawn (the start card stands then). While the pane
 * follows the open note, a pin keeps the note shown; letting it go shows the open note again.
 */
export const VaultShownLine = () => {
  const host = getHost();
  useHostValue(host.vault);
  // None with "Follow the open note" off: nothing swaps, so there is nothing to keep.
  const openNote = useHostValue(host.activeNote);
  const pinned = useHostShownStore((s) => s.pinned);
  useHostVaultReady();
  const queries = useNamedQueryStore((s) => s.queries);
  const brain = useGraphStore((s) => s.brain);
  const [drawn, setDrawn] = useState(() => brain.graph.order);
  useGraphEvents({ structuralChange: () => setDrawn(brain.graph.order) });

  const clearance = useClearance();
  const datasetId = presentHostVaultDatasetId();
  const line = datasetId ? shownLine(vaultShown(queries, datasetId), isVaultFolder(host)) : null;
  if (!line || drawn === 0) return null;
  const canPin = openNote !== null && datasetId !== null && followedNote(queries, datasetId) !== null;
  const pinLabel = pinned ? "Follow the open note" : "Keep this note";

  return (
    <div
      ref={clearance}
      data-vault-shown=""
      // How many dots it speaks of, for the check that the same ones come back.
      data-drawn={drawn}
      className="pointer-events-auto flex max-w-full items-center gap-1 rounded-xl border border-border bg-card/80 py-0.5 pl-3 pr-0.5 text-sm text-foreground shadow-lg backdrop-blur-xl"
    >
      <span className="truncate" title={line}>
        {line}
      </span>
      {canPin && (
        <Button
          variant="ghost"
          size="icon"
          // The label says what a press does, so the state is only drawn: a label that changes and `aria-pressed` would say it twice.
          className={cn("h-7 w-7 shrink-0", pinned ? "bg-accent text-accent-foreground [&_svg]:fill-current" : "text-muted-foreground")}
          data-state={pinned ? "on" : "off"}
          aria-label={pinLabel}
          title={pinLabel}
          onClick={() => useHostShownStore.setState(pinned ? { pinned: false, answered: null } : { pinned: true })}
        >
          <Pin />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0"
        aria-label="Show the whole vault"
        title="Show the whole vault"
        onClick={() => {
          showWholeVault().catch((error: unknown) => console.error("Semantra: Show the whole vault failed.", error));
        }}
      >
        <X />
      </Button>
    </div>
  );
};
