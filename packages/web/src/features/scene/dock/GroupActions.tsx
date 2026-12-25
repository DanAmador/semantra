import type { IDockviewHeaderActionsProps } from "dockview-react";
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelRightClose,
  SquareStack,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import { panelById } from "./panelRegistry";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";

/** The blank same-origin page pop-outs open, under the build's base path (the static build lives under /semantic-graph/). */
export const POPOUT_URL = `${import.meta.env.BASE_URL}popout.html`;

const BUTTON =
  "inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** Move the group to a side with the keyboard: the same `moveTo` call the Dock button makes. */
const MOVES = [
  { position: "left", label: "Move left", Icon: ArrowLeftToLine },
  { position: "right", label: "Move right", Icon: ArrowRightToLine },
  { position: "bottom", label: "Move down", Icon: ArrowDownToLine },
] as const;

/**
 * A group header's buttons (ui-audit/328): one 32 px menu button (Float/Dock, Move left/right/down,
 * Maximise) beside a 32 px Close Panel button. None on an edge group.
 */
export const GroupActions = ({
  api,
  containerApi,
  group,
}: IDockviewHeaderActionsProps) => {
  const [location, setLocation] = useState(api.location.type);
  useEffect(() => {
    const subscription = api.onDidLocationChange(() =>
      setLocation(api.location.type),
    );
    return () => subscription.dispose();
  }, [api]);

  const [active, setActive] = useState(group.activePanel);
  useEffect(() => {
    setActive(group.activePanel);
    const subscription = group.api.onDidActivePanelChange(() =>
      setActive(group.activePanel),
    );
    return () => subscription.dispose();
  }, [group]);

  const [maximized, setMaximized] = useState(
    () => containerApi.hasMaximizedGroup?.() ?? false,
  );
  useEffect(() => {
    setMaximized(containerApi.hasMaximizedGroup?.() ?? false);
    const subscription = containerApi.onDidMaximizedGroupChange?.(() =>
      setMaximized(containerApi.hasMaximizedGroup?.() ?? false),
    );
    return () => subscription?.dispose();
  }, [containerApi]);

  /** Dock returns the group to the side its first Panel belongs to by the registry, as opening a Panel does. */
  const dockPosition = () => {
    const side = panelById(group.panels[0]?.id ?? "")?.side ?? "right";
    return side === "below" ? "bottom" : side;
  };

  if (location === "edge") return null;
  const floating = location === "floating";

  return (
    <div className="flex h-full items-center gap-0.5 px-1">
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) setMaximized(containerApi.hasMaximizedGroup?.() ?? false);
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={BUTTON}
            aria-label="Panel actions"
            title="Panel actions"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() =>
              floating
                ? group.api.moveTo({ position: dockPosition() })
                : containerApi.addFloatingGroup(group)
            }
          >
            {floating ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <SquareStack className="h-4 w-4" aria-hidden="true" />
            )}
            {floating ? "Dock" : "Float"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {MOVES.map(({ position, label, Icon }) => (
            <DropdownMenuItem
              key={position}
              onSelect={() => group.api.moveTo({ position })}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
          {floating ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  (containerApi.hasMaximizedGroup?.() ?? false)
                    ? containerApi.exitMaximizedGroup()
                    : group.api.maximize()
                }
              >
                {maximized ? (
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                )}
                {maximized ? "Restore" : "Maximise"}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {active ? (
        <button
          type="button"
          className={BUTTON}
          aria-label="Close Panel"
          title="Close Panel"
          onClick={() => active.api.close()}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
};
