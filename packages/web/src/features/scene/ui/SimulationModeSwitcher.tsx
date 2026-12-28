import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent } from "react";
import { useShallow } from "zustand/react/shallow";

import { togglePanel, usePanelVisible } from "@/features/scene/dock/panelCommands";
import { presetForceIds } from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { MotionControl } from "@/features/scene/ui/MotionControl";
import { presetIcon } from "@/features/scene/ui/presetIcons";
import { PresetMenu } from "@/features/scene/ui/PresetMenu";
import { PresetTuningPopover } from "@/features/scene/ui/PresetTuningPopover";
import { SimulationPresetForcePopover } from "@/features/scene/ui/SimulationPresetForcePopover";
import { SimulationPresetTooltip } from "@/features/scene/ui/SimulationPresetTooltip";
import { SimulationToggle } from "@/features/scene/ui/SimulationToggle";
import { ArrangementMenu } from "@/features/shell/toolbar/ArrangementMenu";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { useDevModeStore } from "@/shared/config/devMode";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import { cn } from "@/shared/lib/utils";
import { useSimulationConfigStore } from "@/shared/store";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  Popover,
  PopoverAnchor,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/ui";
import {
  SEGMENTED_PILL_ITEM,
  SegmentedPill,
} from "@/shared/ui/primitives/segmented-pill";

/** How long a finger rests on a preset before it opens the tuning popover (a touch has no right-click). */
const LONG_PRESS_MS = 500;

export const SimulationModeSwitcher = () => {
  const devMode = useDevModeStore((state) => state.devMode);
  const fit = useSceneFit();
  // The layout corner at every width (ticket quiet-scene/140): pause, the active preset and a More layouts
  // menu of the rest, which also holds the Cohesion slider. Below `cornerPreset` the tiny form keeps pause
  // and the menu only (spec R14).
  const tiny = !fit.cornerPreset;
  const [selectedForceByPreset, setSelectedForceByPreset] = useState<Record<string, string>>({});
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState("");
  // The preset whose tuning popover is open (R14): a right-click, the menu key or a long press opens it.
  const [tuningPresetId, setTuningPresetId] = useState<string | null>(null);
  // The More layouts menu. It and the tuning popover never stand together over the Scene.
  const [menuOpen, setMenuOpen] = useState(false);
  // The Motion popover (quiet-scene/166) joins them: the corner shows one popover at a time.
  const [motionOpen, setMotionOpen] = useState(false);
  // The Arrangement and Panels popover (ui-audit/228) is one more of them.
  const [arrangementOpen, setArrangementOpen] = useState(false);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const {
    activePresetId,
    presetIds,
    presetsById,
    applyPreset,
    saveCurrentAsPreset,
  } = useSimulationStore(
    useShallow((state) => ({
      activePresetId: state.activePresetId,
      presetIds: state.presetIds,
      presetsById: state.presetsById,
      applyPreset: state.applyPreset,
      saveCurrentAsPreset: state.saveCurrentAsPreset,
    }))
  );
  const setSelectedForceId = useSimulationConfigStore(
    (state) => state.setSelectedForceId
  );

  useEffect(() => {
    const activePreset = presetsById[activePresetId];
    if (activePreset) {
      setPresetNameInput(activePreset.label);
    }
  }, [activePresetId, presetsById]);

  const handleSavePresetName = () => {
    const trimmed = presetNameInput.trim();
    if (!trimmed) return;
    const isCustom = activePresetId.startsWith("preset:");
    saveCurrentAsPreset({
      id: isCustom ? activePresetId : undefined,
      label: trimmed,
      activate: true,
    });
    setIsPopoverOpen(false);
  };

  /** Tuning acts on the live forces, so the preset is applied first (R14). */
  const openTuning = (presetId: string) => {
    if (presetId !== activePresetId) applyPreset(presetId);
    setIsPopoverOpen(false);
    setMenuOpen(false);
    setMotionOpen(false);
    setTuningPresetId(presetId);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };

  useEffect(() => cancelLongPress, []);

  // Tuning acts on the active preset only. A touch on a preset button does not reach Radix's outside-press
  // check (its pointerdown is stopped above), so a switch closes the popover here.
  useEffect(() => {
    setTuningPresetId((current) => (current !== null && current !== activePresetId ? null : current));
  }, [activePresetId]);

  /** Handlers that open a preset's tuning popover: right-click, the menu key (or Shift+F10), a long press. */
  const tuningHandlers = (presetId: string) => ({
    onContextMenu: (event: ReactMouseEvent) => {
      // Not the pill's menu: stop it here so the tuning popover is the only thing that opens.
      event.preventDefault();
      event.stopPropagation();
      cancelLongPress();
      openTuning(presetId);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        openTuning(presetId);
      }
    },
    onPointerDown: (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      // The pill's context menu has a long press of its own; a preset's is the tuning popover.
      event.stopPropagation();
      longPressed.current = false;
      cancelLongPress();
      longPressTimer.current = setTimeout(() => {
        longPressed.current = true;
        openTuning(presetId);
      }, LONG_PRESS_MS);
    },
    onPointerUp: cancelLongPress,
    onPointerCancel: cancelLongPress,
    onPointerLeave: cancelLongPress,
  });

  // Sandboxes (Draft) are for dev mode, but the active layout always shows.
  const offeredPresets = presetIds
    .map((presetId) => presetsById[presetId])
    .filter((preset): preset is NonNullable<typeof preset> => !!preset && (!preset.devOnly || devMode || preset.id === activePresetId));

  // On screen, not just open: one behind another tab or folded in Thin comes to the front.
  const physicsShown = usePanelVisible("physics");

  const togglePhysicsPanel = () => togglePanel("physics");

  return (
    // Placed by the scene's bottom-right layout zone (#83), under the jobs pill.
    <div className="pointer-events-auto" {...tourAnchorProps("layout-presets")}>
      <TooltipProvider>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <SegmentedPill>
              <SimulationToggle />
              <MotionControl
                open={motionOpen}
                onOpenChange={(open) => {
                  setMotionOpen(open);
                  if (open) {
                    setMenuOpen(false);
                    setTuningPresetId(null);
                    setArrangementOpen(false);
                  }
                }}
              />
              <ArrangementMenu
                open={arrangementOpen}
                onOpenChange={(open) => {
                  setArrangementOpen(open);
                  if (open) {
                    setMotionOpen(false);
                    setMenuOpen(false);
                    setTuningPresetId(null);
                  }
                }}
              />
              <div aria-hidden className="mx-0.5 h-5 w-px bg-white/10" />
              <ToggleGroup
                type="single"
                role="radiogroup"
                aria-label="Simulation mode"
                value={activePresetId}
                onValueChange={(value) => {
                  if (value) {
                    applyPreset(value);
                  }
                }}
                className="flex items-center gap-1"
              >
                {offeredPresets
                  .filter((preset) => !tiny && preset.id === activePresetId)
                  .map((preset) => {
                    const presetId = preset.id;
                    const Icon = presetIcon(preset);
                    const isActive = activePresetId === presetId;
                    const forceIds = presetForceIds(preset);
                    const selectedForceId = selectedForceByPreset[presetId] ?? forceIds[0] ?? "link";

                    return (
                      <Tooltip key={presetId}>
                        <PresetTuningPopover
                          presetId={presetId}
                          open={tuningPresetId === presetId}
                          onOpenChange={(open) => {
                            setTuningPresetId(open ? presetId : null);
                            if (open) setMotionOpen(false);
                          }}
                        >
                          <TooltipTrigger asChild>
                            <ToggleGroupItem
                              ref={(node) => {
                                itemRefs.current[presetId] = node;
                              }}
                              value={presetId}
                              aria-label={preset.label}
                              {...tuningHandlers(presetId)}
                              // The group's `onValueChange` applies the preset (a click or a key):
                              // applying it here as well ran every preset switch twice (#185).
                              // The raw force editor exposes the engine's internals: dev-only (the Physics Panel is everyone's).
                              onClick={() => {
                                if (longPressed.current) {
                                  longPressed.current = false;
                                  return;
                                }
                                if (isActive) {
                                  if (devMode) setIsPopoverOpen((prev) => !prev);
                                  return;
                                }
                                if (devMode) setIsPopoverOpen(true);
                                setSelectedForceByPreset((previous) => ({
                                  ...previous,
                                  [presetId]: previous[presetId] ?? forceIds[0] ?? "link",
                                }));
                              }}
                              className={cn(
                                SEGMENTED_PILL_ITEM,
                                isActive
                                  ? "bg-white/15 text-white shadow-sm hover:bg-slate-800/80"
                                  : "text-slate-400 hover:bg-slate-800/80 hover:text-white"
                              )}
                            >
                              <Icon className="h-4 w-4" />
                            </ToggleGroupItem>
                          </TooltipTrigger>
                        </PresetTuningPopover>
                        <SimulationPresetTooltip preset={preset} />
                        {isActive && devMode ? (
                          <Popover open={isPopoverOpen} onOpenChange={setIsPopoverOpen}>
                            <PopoverAnchor
                              virtualRef={{
                                get current() {
                                  return itemRefs.current[presetId] ?? null;
                                },
                              }}
                            />
                            <SimulationPresetForcePopover
                              presetName={presetNameInput}
                              onPresetNameChange={setPresetNameInput}
                              onSave={handleSavePresetName}
                              forceIds={forceIds}
                              selectedForceId={selectedForceId}
                              onSelectForce={(forceId) => {
                                setSelectedForceByPreset((previous) => ({
                                  ...previous,
                                  [presetId]: forceId,
                                }));
                                setSelectedForceId(forceId);
                              }}
                            />
                          </Popover>
                        ) : null}
                      </Tooltip>
                    );
                  })}
              </ToggleGroup>
              <PresetMenu
                presets={offeredPresets}
                activePresetId={activePresetId}
                onPick={(id) => applyPreset(id)}
                open={menuOpen}
                onOpenChange={(open) => {
                  setMenuOpen(open);
                  if (open) {
                    setTuningPresetId(null);
                    setMotionOpen(false);
                  }
                }}
              />
            </SegmentedPill>
        </ContextMenuTrigger>
        {/* Physics is everyone's Panel (spec R28): the row is there with Developer tools off too. */}
        <ContextMenuContent className="border-white/10 bg-slate-950/95 text-slate-100 shadow-2xl backdrop-blur-md">
          <ContextMenuItem onClick={togglePhysicsPanel}>
            {physicsShown ? "Close Physics Panel" : "Open Physics Panel"}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      </TooltipProvider>
    </div>
  );
};
