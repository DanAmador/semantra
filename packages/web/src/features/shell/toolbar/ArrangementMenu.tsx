import { LayoutPanelLeft } from "lucide-react";
import { useState } from "react";

import { LayoutSection } from "./LayoutSection";
import { PanelsSection } from "./PanelsSection";

import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { getHost } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui";
import { SEGMENTED_PILL_ITEM } from "@/shared/ui/primitives/segmented-pill";

export const ARRANGEMENT_LABEL = "Arrangement";

/**
 * The corner's Arrangement button and its popover (ui-audit/228; the owner's ruling of 2026-11-12): the
 * Arrangement (the Layouts: where the Panels sit) and the Panels list, which were the View menu's two
 * lower sections. A phone shows Panels only (its Panels open in a sheet, no Arrangement applies), and so
 * does a host that picks the Arrangement itself (Obsidian). Open state is the corner's, so the corner
 * shows one popover at a time.
 */
export const ArrangementMenu = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
  const phone = useIsPhone();
  const showArrangement = !phone && getHost().preferredLayout === undefined;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={showArrangement ? "Arrangement and Panels" : "Panels"}
          aria-pressed={open}
          title={showArrangement ? "Where the Panels sit, and which are open" : "Which Panels are open"}
          className={cn(
            SEGMENTED_PILL_ITEM,
            open ? "bg-white/15 text-white shadow-sm hover:bg-slate-800/80" : "text-slate-400 hover:bg-slate-800/80 hover:text-white",
          )}
        >
          <LayoutPanelLeft aria-hidden className="mx-auto h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
        aria-label="Arrangement and Panels"
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto border-white/15 bg-slate-900/95 p-0 text-slate-100 backdrop-blur-sm"
      >
        {showArrangement ? (
          <section aria-label={ARRANGEMENT_LABEL} className="border-b border-white/10 p-1.5">
            <h3 className="px-2 pb-1 pt-1 text-[11px] font-medium text-slate-400">{ARRANGEMENT_LABEL}</h3>
            <LayoutSection />
          </section>
        ) : null}
        <section aria-label="Panels" className="p-1.5">
          <h3 className="px-2 pb-1 pt-1 text-[11px] font-medium text-slate-400">Panels</h3>
          {/* On a phone a Panel opens in the sheet under this popover: it gets out of the way (scene-ux R23). */}
          <PanelsSection onToggled={phone ? () => onOpenChange(false) : undefined} />
        </section>
      </PopoverContent>
    </Popover>
  );
};
