import { ChevronDown, Settings, SlidersHorizontal } from "lucide-react";
import { type ReactNode } from "react";
import { Link } from "react-router-dom";

import { Row, SwitchRow } from "./MenuRow";
import { NamedSlider } from "./TerritoryReachRow";
import { useToolbarFit } from "./toolbarFit";
import { TOOLBAR_BUTTON_CLASS } from "./toolbarStyles";

import { switchDimensionality } from "@/features/scene/camera/dimensionalityReframe";
import { ROUTES } from "@/shared/config/routes";
import { getHost } from "@/shared/host/currentHost";
import { PHONE_ROW_TAP_44 } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";
import {
  useSimulationCameraProjection,
  useSimulationConfigStore,
  useSimulationDimensionality,
  usePerspectiveFov,
} from "@/shared/store/simulationConfigStore";
import { Button, Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/shared/ui";

/**
 * How the scene looks (ticket quiet-scene/132 moved the toolbar's Blueprint, Capture and 2D/3D here;
 * quiet-scene/165 cut Follow graph, Link labels, Path labels and Highlight): 3D (off is 2D, the
 * layout's dimensions, `switchDimensionality`) and Depth (off is Flat, the camera's perspective: two
 * separate settings, so two switches), field of view while Depth is on (Capture block moved to the right-click menu and the Inspector, quiet-scene/164). The Blueprint is a toolbar button (quiet-scene/163).
 * Path labels stay on the T key.
 */
const ViewSection = () => {
  const dimensionality = useSimulationDimensionality();
  const projection = useSimulationCameraProjection();
  const setProjection = useSimulationConfigStore((s) => s.setCameraProjection);
  const fov = usePerspectiveFov();
  const setFov = useSimulationConfigStore((s) => s.setPerspectiveFov);

  return (
    <div className="flex flex-col gap-0.5">
      <SwitchRow
        label="3D"
        checked={dimensionality === 3}
        onCheckedChange={(on) => switchDimensionality(on ? 3 : 2)}
        title="On lays the graph out in space, off flattens it onto a plane"
      />
      <SwitchRow
        label="Depth"
        checked={projection === "perspective"}
        onCheckedChange={(on) => setProjection(on ? "perspective" : "orthographic")}
        title="On: far nodes look smaller. Off: every node keeps its size"
      />
      {projection === "perspective" ? (
        <Row label="Field of view">
          <NamedSlider
            name="Field of view"
            value={fov}
            min={10}
            max={90}
            step={1}
            onValueChange={setFov}
            display={`${Math.round(fov)}°`}
          />
        </Row>
      ) : null}
    </div>
  );
};

/**
 * The way to Settings from the Scene, at every width (#178). It closes the menu on the way, or the
 * menu would stay open over what it opens. A host with settings of its own (Obsidian) gets those;
 * elsewhere it is the Settings page, where the theme lives now, not on the toolbar.
 */
const SettingsRow = () => {
  const host = getHost();
  const icon = <Settings className="h-4 w-4" aria-hidden="true" />;
  return (
    <div className="p-1.5">
      <PopoverClose asChild>
        <Button asChild variant="ghost" size="sm" className={cn("w-full justify-start gap-2 text-[13px] text-slate-200", PHONE_ROW_TAP_44)}>
          {host.openSettings ? (
            <button type="button" onClick={() => host.openSettings?.()}>
              {icon}
              Settings
            </button>
          ) : (
            <Link to={ROUTES.settings} title="Theme and other settings">
              {icon}
              Settings
              <span aria-hidden="true" className="ml-auto text-[11px] font-normal text-slate-400">
                Theme
              </span>
            </Link>
          )}
        </Button>
      </PopoverClose>
    </div>
  );
};

const Group = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <section aria-label={title} className={cn("border-b border-white/10 p-1.5 last:border-b-0", className)}>
    <h3 className="px-2 pb-1 pt-1 text-[11px] font-medium text-slate-400">{title}</h3>
    {children}
  </section>
);

/**
 * The toolbar's View menu (#83; spec R5): only how the scene looks (3D, Depth, field of view) in short rows (3D, Depth, Settings only). The
 * Arrangement and the Panels list are the corner's (`ArrangementMenu`, ui-audit/228). The actions are the bar's and the More actions menu's (`SceneToolbar`); the territory
 * reach is in the Group menu (#147 ruling 1, scene-ux R18). The layout presets and pause live in
 * their own corner control (`SimulationModeSwitcher`, bottom-right zone). Its last row opens
 * Settings, where the theme went when it left the toolbar (#178). Its word and chevron show from
 * `labels`; below it the button is its icon, and it never shrinks.
 */
export const ViewMenu = () => {
  const fit = useToolbarFit();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="View"
          title="How the scene looks"
          // Never shrinks and never folds away: keeps its place in a narrow Scene.
          className={cn(TOOLBAR_BUTTON_CLASS, fit.viewButtonClass)}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className={fit.labelClass}>View</span>
          <ChevronDown className={cn("h-3 w-3 text-slate-400", fit.labelClass)} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        aria-label="View options"
        className="max-h-[var(--radix-popover-content-available-height)] w-72 overflow-y-auto border-white/15 bg-slate-900/95 p-0 text-slate-100 backdrop-blur-sm"
      >
        <Group title="View">
          <ViewSection />
        </Group>
        <SettingsRow />
      </PopoverContent>
    </Popover>
  );
};
