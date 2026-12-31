import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { useDockStore } from "../dockStore";
import { openPanel } from "../panelCommands";
import { PanelContent } from "../PanelContent";
import { PanelList } from "../PanelList";
import { listPanels, type PanelDefinition, type PanelId } from "../panelRegistry";
import { TAB_TITLES, tabIcon } from "../tabTitles";

import { usePhoneSheetStore } from "./phoneSheetStore";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { SCENE_OBSTRUCTION_ATTR } from "@/features/shell/obstructions/sceneObstructions";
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

/** The `+` button: every offered Panel, open ones ticked; picking one shows it, the one showing closes its tab. */
const PanelsPicker = () => {
  const [pickerOpen, setPickerOpen] = useState(false);
  return (
    <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
      <PopoverTrigger asChild>
        <IconButton
          icon={Plus}
          label="Panels"
          className="h-[44px] min-h-[44px] w-[44px] min-w-[44px] shrink-0 touch-manipulation text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-[18px]"
        />
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-56 p-1">
        <PanelList label="Panels to open" density="touch" onToggled={() => setPickerOpen(false)} />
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
  const tabsListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!shown || !active) return;
    tabsListRef.current
      ?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [shown, active, tabs.length]);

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
      // The camera frames an answer above the sheet, not behind it.
      {...{ [SCENE_OBSTRUCTION_ATTR]: "" }}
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
        <div className="flex shrink-0 items-center border-b border-border px-[4px] pb-[6px]">
          <TabsList
            ref={tabsListRef}
            aria-label="Open Panels"
            className="flex h-auto min-h-[44px] min-w-0 flex-1 items-center justify-start gap-[2px] overflow-x-auto bg-transparent p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((id) => {
              const label = definitions.get(id)?.label ?? id;
              const shortLabel = TAB_TITLES[id] ?? label;
              const Icon = tabIcon(id);
              const isActive = id === active;
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  aria-label={label}
                  title={isActive ? undefined : label}
                  className={cn(
                    "relative h-[44px] min-h-[44px] touch-manipulation rounded-lg text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground data-[state=active]:shadow-none",
                    isActive
                      ? "shrink-0 gap-[6px] px-[10px]"
                      : "min-w-[28px] flex-[0_1_44px] px-0 before:absolute before:left-1/2 before:top-1/2 before:h-[44px] before:w-[44px] before:-translate-x-1/2 before:-translate-y-1/2 before:content-['']",
                  )}
                >
                  <Icon aria-hidden="true" className="h-[16px] w-[16px] shrink-0" />
                  {isActive ? <span>{shortLabel}</span> : null}
                </TabsTrigger>
              );
            })}
          </TabsList>
          <PanelsPicker />
          <IconButton
            icon={X}
            label="Close"
            onClick={hide}
            className="h-[44px] min-h-[44px] w-[44px] min-w-[44px] shrink-0 touch-manipulation text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-[18px]"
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
