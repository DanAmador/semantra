import { LayoutGrid, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { useDockStore } from "../dockStore";
import { openPanel } from "../panelCommands";
import { PanelContent } from "../PanelContent";
import { listPanels, type PanelDefinition, type PanelId } from "../panelRegistry";
import { usePanelsMenu } from "../usePanelsMenu";

import { usePhoneSheetStore } from "./phoneSheetStore";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { cn } from "@/shared/lib/utils";
import { IconButton } from "@/shared/ui/primitives/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";

/** A swipe down on the handle hides the sheet past this distance, or faster than this (spec §10). */
const HIDE_DISTANCE_PX = 80;
const HIDE_VELOCITY_PX_PER_MS = 0.5;

/**
 * The handle's swipe: the sheet follows the finger down, and lets go to hide (far or fast enough)
 * or to spring back. An upward drag never moves it.
 */
const useSwipeToHide = (hide: () => void) => {
  const start = useRef<{ y: number; time: number } | null>(null);
  const [offset, setOffset] = useState(0);

  const end = (event: PointerEvent<HTMLElement>, release: boolean) => {
    const from = start.current;
    start.current = null;
    setOffset(0);
    if (!from || !release) return;
    const dy = event.clientY - from.y;
    const velocity = dy / Math.max(1, performance.now() - from.time);
    if (dy > HIDE_DISTANCE_PX || (dy > 0 && velocity > HIDE_VELOCITY_PX_PER_MS)) hide();
  };

  return {
    offset,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        start.current = { y: event.clientY, time: performance.now() };
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // A pointer that is already gone cannot be captured; the drag still works while it stays on the handle.
        }
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (start.current) setOffset(Math.max(0, event.clientY - start.current.y));
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false),
    },
  };
};

/** The Panels button: every offered Panel, open ones marked; picking one shows it, the one showing closes its tab. */
const PanelsPicker = () => {
  const { panels, isOpen, toggle } = usePanelsMenu();
  const [pickerOpen, setPickerOpen] = useState(false);
  return (
    <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-9 min-h-[44px] shrink-0 touch-manipulation items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <LayoutGrid aria-hidden="true" className="h-4 w-4" />
          Panels
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-56 p-1">
        <ul aria-label="Panels to open" className="flex flex-col gap-0.5">
          {panels.map((panel) => {
            const open = isOpen(panel.id);
            return (
              <li key={panel.id}>
                <button
                  type="button"
                  aria-pressed={open}
                  title={panel.description}
                  onClick={() => {
                    toggle(panel.id);
                    setPickerOpen(false);
                  }}
                  className={cn(
                    "flex h-10 min-h-[44px] w-full touch-manipulation items-center rounded-md px-2.5 text-left text-base transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    open ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {panel.label}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
};

/**
 * The phone's Panels (spec §10): one at a time, in a sheet over the Scene's bottom. Non-modal, so the
 * Scene behind it stays live; it takes pointer events on itself only, and the Scene keeps every
 * touch above it (one finger orbits, double-tap, the long-press Explore).
 */
export const PhonePanelSheet = () => {
  const shown = usePhoneSheetStore((state) => state.shown);
  const tabs = usePhoneSheetStore((state) => state.tabs);
  const active = usePhoneSheetStore((state) => state.active);
  const hide = usePhoneSheetStore((state) => state.hide);
  const definitions = useMemo<ReadonlyMap<string, PanelDefinition>>(
    () => new Map(listPanels().map((panel) => [panel.id, panel])),
    [],
  );
  const { offset, handlers } = useSwipeToHide(hide);

  // StrictMode (dev) runs the cleanup below and the effect again on the same instance: the sheet it
  // lowered comes back up. A real remount (back from a desktop) is a new instance, and stays down.
  const loweredByCleanup = useRef(false);
  useEffect(() => {
    const sheet = usePhoneSheetStore.getState();
    // The drawer's faces closed while the sheet was away (a desktop round trip): their tabs go too.
    if (!useDatasetsDrawerStore.getState().open) {
      sheet.close("datasets");
      sheet.close("connector-library");
    }
    sheet.setMounted(true);
    if (loweredByCleanup.current) {
      loweredByCleanup.current = false;
      usePhoneSheetStore.setState((state) => ({ shown: state.tabs.length > 0 }));
    }
    // Opens asked for before the sheet was there (a Workbench page parked the Scene first) open now.
    for (const id of useDockStore.getState().takePending()) openPanel(id);
    // Leaving, the tabs stay but the sheet is down: coming back it never pops up unasked.
    return () => {
      loweredByCleanup.current = usePhoneSheetStore.getState().shown;
      usePhoneSheetStore.setState({ mounted: false, shown: false });
    };
  }, []);

  if (!shown) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A key pressed in the Panels list (portalled out of the sheet) is the list's to close.
    if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    hide();
  };

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label="Panels"
      onKeyDown={onKeyDown}
      style={offset > 0 ? { transform: `translateY(${offset}px)` } : undefined}
      className="pointer-events-auto fixed inset-x-0 bottom-0 z-30 flex h-[60dvh] flex-col overflow-hidden rounded-t-xl border-t border-border bg-card pb-[var(--safe-area-inset-bottom)] text-card-foreground shadow-[0_-8px_24px_rgba(0,0,0,0.18)]"
    >
      <div
        data-sheet-handle=""
        aria-hidden="true"
        style={{ touchAction: "none" }}
        className="flex h-6 shrink-0 cursor-grab items-center justify-center"
        {...handlers}
      >
        <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
      </div>
      <Tabs
        value={active ?? ""}
        onValueChange={(id) => openPanel(id as PanelId)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 pb-1.5">
          <TabsList
            aria-label="Open Panels"
            className="h-9 min-w-0 flex-1 justify-start overflow-x-auto bg-transparent p-0"
          >
            {tabs.map((id) => (
              <TabsTrigger
                key={id}
                value={id}
                className="h-8 min-h-[44px] touch-manipulation px-2.5 text-sm text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground data-[state=active]:shadow-none"
              >
                {definitions.get(id)?.label ?? id}
              </TabsTrigger>
            ))}
          </TabsList>
          <PanelsPicker />
          <IconButton
            icon={X}
            label="Close"
            onClick={hide}
            className="h-9 min-h-[44px] w-9 min-w-[44px] text-muted-foreground hover:bg-accent hover:text-foreground"
            iconClassName="h-4 w-4"
          />
        </div>
        {tabs.map((id) => {
          const definition = definitions.get(id);
          return definition ? (
            <TabsContent key={id} value={id} className="mt-0 min-h-0 flex-1 ring-offset-0">
              <PanelContent panel={definition} />
            </TabsContent>
          ) : null;
        })}
      </Tabs>
    </section>
  );
};
