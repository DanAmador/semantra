import { Orbit } from "lucide-react";

import { Row, SwitchRow } from "@/features/shell/toolbar/MenuRow";
import { SegmentedToggle, type SegmentedOption } from "@/features/shell/toolbar/SegmentedToggle";
import { NamedSlider } from "@/features/shell/toolbar/TerritoryReachRow";
import {
  AMBIENT_CONTROLS_ATTR,
  setOrbitSpeed,
  setWanderPace,
  setWanderStyle,
  startAmbient,
  stopAmbient,
  useAmbientStore,
  WANDER_PACE_MAX_S,
  WANDER_PACE_MIN_S,
  type OrbitSpeed,
  type WanderStyle,
} from "@/features/scene/camera/ambient/ambientStore";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { cn } from "@/shared/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui";
import { SEGMENTED_PILL_ITEM } from "@/shared/ui/primitives/segmented-pill";

export const MOTION_LABEL = "Motion";

const ORBIT_SPEED_OPTIONS: readonly SegmentedOption<OrbitSpeed>[] = [
  { value: "calm", label: "Calm", title: "Turn very slowly" },
  { value: "slow", label: "Slow", title: "Turn slowly" },
  { value: "lively", label: "Lively", title: "Turn a little faster" },
];

const WANDER_STYLE_OPTIONS: readonly SegmentedOption<WanderStyle>[] = [
  { value: "trails", label: "Trails", title: "Walk from a node to a neighbour not seen yet" },
  { value: "random", label: "Random", title: "Jump to any node" },
];

/**
 * The ambient camera's rows (quiet-scene/166; they were the View menu's Motion section, obsidian-demo/150):
 * Orbit turns the camera slowly, Wander hops from node to node. Starting one closes the popover, so the
 * Scene shows it run. Any touch on the page then stops it, but these rows are marked, so setting them does
 * not. Speed, path and pace are set before starting and are not saved. Orbit is off while the system asks
 * for reduced motion.
 */
const MotionRows = ({ onStarted }: { onStarted: () => void }) => {
  const mode = useAmbientStore((s) => s.mode);
  const orbitSpeed = useAmbientStore((s) => s.orbitSpeed);
  const wanderStyle = useAmbientStore((s) => s.wanderStyle);
  const paceS = useAmbientStore((s) => s.wanderPaceS);
  const reducedMotion = prefersReducedMotion();
  const toggle = (which: "orbit" | "wander") => (on: boolean) => {
    if (!on) return stopAmbient();
    startAmbient(which);
    if (useAmbientStore.getState().mode === which) onStarted();
  };
  return (
    <div className="flex flex-col gap-0.5">
      <SwitchRow
        label="Orbit"
        checked={mode === "orbit"}
        onCheckedChange={toggle("orbit")}
        disabled={reducedMotion}
        title={reducedMotion ? "Off while your system asks for reduced motion" : "Turn the camera slowly until you touch the Scene"}
      />
      <Row label="Speed">
        <SegmentedToggle ariaLabel="Orbit speed" value={orbitSpeed} options={ORBIT_SPEED_OPTIONS} onValueChange={setOrbitSpeed} className="w-36" />
      </Row>
      <SwitchRow
        label="Wander"
        checked={mode === "wander"}
        onCheckedChange={toggle("wander")}
        title="Go from node to node until you touch the Scene"
      />
      <Row label="Path">
        <SegmentedToggle ariaLabel="Wander path" value={wanderStyle} options={WANDER_STYLE_OPTIONS} onValueChange={setWanderStyle} className="w-36" />
      </Row>
      <Row label="Pace">
        <NamedSlider
          name="Wander pace"
          value={paceS}
          min={WANDER_PACE_MIN_S}
          max={WANDER_PACE_MAX_S}
          step={1}
          onValueChange={setWanderPace}
          display={`${paceS} s`}
        />
      </Row>
    </div>
  );
};

/**
 * The corner's Motion button and its popover (quiet-scene/166). Open state is the switcher's, so the corner
 * never shows two popovers at once. The button is not marked as an ambient control: pressing it while the
 * camera moves stops the move, like any touch. The popover content is marked (it is portaled out of the pill).
 */
export const MotionControl = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
  const running = useAmbientStore((s) => s.mode !== "off");
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={MOTION_LABEL}
          aria-pressed={running}
          title="Turn or walk the camera on its own"
          className={cn(
            SEGMENTED_PILL_ITEM,
            running ? "bg-white/15 text-white shadow-sm hover:bg-slate-800/80" : "text-slate-400 hover:bg-slate-800/80 hover:text-white",
          )}
        >
          <Orbit aria-hidden className="mx-auto h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        aria-label="Motion options"
        {...{ [AMBIENT_CONTROLS_ATTR]: "" }}
        className="w-[min(18rem,calc(100vw-1.5rem))] border-white/15 bg-slate-900/95 p-1.5 text-slate-100 backdrop-blur-sm"
      >
        <section aria-label={MOTION_LABEL}>
          <h3 className="px-2 pb-1 pt-1 text-[11px] font-medium text-slate-400">{MOTION_LABEL}</h3>
          <MotionRows onStarted={() => onOpenChange(false)} />
        </section>
      </PopoverContent>
    </Popover>
  );
};
