import { useMemo } from "react";

import {
  useShortcutHints,
  type SceneShortcut,
  type SceneShortcutGroup,
} from "@/features/interaction/adapters/sceneShortcuts";
import { openClickLabel } from "@/features/host-vault/vaultNodeAction";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { getHost } from "@/shared/host/currentHost";
import { usePointerCapability } from "@/shared/hooks/usePointerCapability";
import { useSimulationDimensionality } from "@/shared/store/simulationConfigStore";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui";

const GROUP_ORDER: SceneShortcutGroup[] = [
  "Navigate",
  "Select and explore",
  "Queries",
  "Timeline",
  "View",
];

interface GestureRow {
  gesture: string;
  description: string;
}

/**
 * Verified against the real handlers, not assumed — and, per fix round 1
 * (I1), read the LIVE mode rather than assuming 3D:
 * `useConfigureCameraControls.ts` wires `mouseButtons.left = dimensionality
 * === 2 ? TRUCK : ROTATE` — left-drag PANS in 2D and only orbits in 3D, while
 * `.right = TRUCK` (pan) and `.wheel = DOLLY` (zoom) hold in both modes.
 * `Viewport.tsx`'s `handleDoubleClick` fires the same `cameraFocus` intent
 * the `F` row above does; Escape's step-back is the `clear-selection` row.
 */
const pointerGestures = (dimensionality: 2 | 3): GestureRow[] => [
  {
    gesture: "Drag",
    description: dimensionality === 2 ? "Pan across the graph." : "Orbit around the graph.",
  },
  { gesture: "Right-drag", description: "Pan across the graph." },
  { gesture: "Scroll", description: "Zoom in and out." },
  { gesture: "Double-click", description: "Focus on whatever is under the pointer." },
  { gesture: "Click a hub", description: "Expand that Group. With Shift, Ctrl or \u2318 it only selects." },
  { gesture: "Click a Group name", description: "Collapse that Group into its hub. With Shift, Ctrl or \u2318 it only selects." },
  { gesture: "Esc", description: "Step back: clears the selection or cancels the current mode." },
];

/**
 * Touch equivalents (fix round 1, M3): `useConfigureCameraControls.ts`'s touch
 * branch wires `touches.one = dimensionality === 2 ? TOUCH_TRUCK :
 * TOUCH_ROTATE` (same pan/orbit split as the one-button pointer drag above)
 * and `touches.two = TOUCH_DOLLY_TRUCK` (pinch zooms, two-finger drag pans),
 * and disables every mouse binding outright — so the pointer section would be
 * actively wrong on a touch-only device, not merely incomplete.
 */
const touchGestures = (dimensionality: 2 | 3): GestureRow[] => [
  {
    gesture: "Drag",
    description: dimensionality === 2 ? "Pan across the graph." : "Orbit around the graph.",
  },
  { gesture: "Pinch", description: "Zoom in and out." },
  { gesture: "Double-tap", description: "Focus on whatever is under your finger." },
  { gesture: "Tap a hub", description: "Expand that Group. Press and hold it to select or explore instead." },
  { gesture: "Tap a Group name", description: "Collapse that Group into its hub." },
  { gesture: "Esc", description: "Step back: clears the selection or cancels the current mode." },
];

const groupShortcuts = (
  shortcuts: readonly SceneShortcut[]
): Map<SceneShortcutGroup, SceneShortcut[]> => {
  const groups = new Map<SceneShortcutGroup, SceneShortcut[]>();
  for (const shortcut of shortcuts) {
    const bucket = groups.get(shortcut.group);
    if (bucket) bucket.push(shortcut);
    else groups.set(shortcut.group, [shortcut]);
  }
  return groups;
};

const ShortcutRow = ({ label, keys }: { label: string; keys: string }) => (
  <li className="flex items-center justify-between gap-4">
    <span>{label}</span>
    <kbd className="shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
      {keys}
    </kbd>
  </li>
);

/**
 * The `?` cheatsheet (#59): plain-language help for the scene's keyboard
 * shortcuts and mouse gestures. Reads `useShortcutHints()` — the same
 * `SCENE_SHORTCUTS` table the keyboard adapters dispatch from — so this list
 * can never drift out of sync with what actually fires; there is no second,
 * hand-maintained copy of the shortcuts.
 */
export const ShortcutsCheatsheet = () => {
  const isOpen = useCheatsheetStore((s) => s.isOpen);
  const close = useCheatsheetStore((s) => s.close);
  const shortcuts = useShortcutHints();
  const grouped = useMemo(() => groupShortcuts(shortcuts), [shortcuts]);

  const dimensionality = useSimulationDimensionality();
  const isTouch = usePointerCapability() === "coarse";
  // Only a host that opens notes has the click that opens one (obsidian-launch 317).
  const opensNotes = Boolean(getHost().openNote);
  const gestures = isTouch
    ? touchGestures(dimensionality)
    : [
        ...(opensNotes ? [{ gesture: openClickLabel(), description: "Open that note. Shift-click selects more." }] : []),
        ...pointerGestures(dimensionality),
      ];
  const gestureSectionLabel = isTouch ? "Touch" : "Mouse";

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Quick ways to move around and work with the graph. Press Esc to close this.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1 text-sm">
          {GROUP_ORDER.filter((group) => grouped.has(group)).map((group) => (
            <section key={group}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group}
              </h3>
              <ul className="space-y-1.5">
                {grouped.get(group)!.map((shortcut) => (
                  <ShortcutRow key={shortcut.id} label={shortcut.label} keys={shortcut.keys} />
                ))}
              </ul>
            </section>
          ))}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {gestureSectionLabel}
            </h3>
            <ul className="space-y-1.5">
              {gestures.map((gesture) => (
                <ShortcutRow
                  key={gesture.gesture}
                  label={gesture.description}
                  keys={gesture.gesture}
                />
              ))}
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
};
