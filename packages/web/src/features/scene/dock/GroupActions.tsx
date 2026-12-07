import type { IDockviewHeaderActionsProps } from "dockview-react";
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, Maximize2, X, PanelRightClose, SquareStack } from "lucide-react";
import { useEffect, useState } from "react";

import { panelById } from "./panelRegistry";

/** The blank same-origin page pop-outs open, under the build's base path (the static build lives under /semantic-graph/). */
export const POPOUT_URL = `${import.meta.env.BASE_URL}popout.html`;

const BUTTON =
  "inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** Move the group to a side with the keyboard: the same `moveTo` call the Dock button makes. */
const MOVES = [
  { position: "left", label: "Move left", Icon: ArrowLeftToLine },
  { position: "right", label: "Move right", Icon: ArrowRightToLine },
  { position: "bottom", label: "Move down", Icon: ArrowDownToLine },
] as const;

/**
 * A group header's buttons (spec §5): Float or Dock, Close Panel (the active Panel, the keyboard route), Maximise. None on an edge
 * group.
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

  /** Dock returns the group to the side its first Panel belongs to by the registry, as opening a Panel does. */
  const dockPosition = () => {
    const side = panelById(group.panels[0]?.id ?? "")?.side ?? "right";
    return side === "below" ? "bottom" : side;
  };

  if (location === "edge") return null;
  const floating = location === "floating";

  return (
    <div className="flex h-full items-center gap-0.5 px-1">
      <button
        type="button"
        className={BUTTON}
        aria-label={floating ? "Dock" : "Float"}
        title={floating ? "Dock" : "Float"}
        onClick={() =>
          floating
            ? group.api.moveTo({ position: dockPosition() })
            : containerApi.addFloatingGroup(group)
        }
      >
        {floating ? (
          <PanelRightClose className="h-3.5 w-3.5" />
        ) : (
          <SquareStack className="h-3.5 w-3.5" />
        )}
      </button>
      {MOVES.map(({ position, label, Icon }) => (
        <button
          key={position}
          type="button"
          className={BUTTON}
          aria-label={label}
          title={label}
          onClick={() => group.api.moveTo({ position })}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
      {active ? (
        <button
          type="button"
          className={BUTTON}
          aria-label="Close Panel"
          title="Close Panel"
          onClick={() => active.api.close()}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
      {floating ? null : (
        <button
          type="button"
          className={BUTTON}
          aria-label="Maximise"
          title="Maximise"
          onClick={() =>
            containerApi.hasMaximizedGroup()
              ? containerApi.exitMaximizedGroup()
              : group.api.maximize()
          }
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
