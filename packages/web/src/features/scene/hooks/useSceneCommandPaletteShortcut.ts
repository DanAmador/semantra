import { useEffect } from "react";

import { dispatchSceneShortcuts } from "@/features/interaction/adapters/sceneShortcuts";
import { isSceneParked } from "@/features/scene/state/sceneSessionStore";
import { inAppScope } from "@/shared/host/appScope";

/**
 * Listens for the `dom-action` rows of `SCENE_SHORTCUTS` (Cmd/Ctrl+K) to toggle the
 * command palette, a DOM concern kept separate from `useKeyboardAdapter`'s intent engine.
 */
export function useSceneCommandPaletteShortcut() {
  useEffect(() => {
    const handleKeyDown = inAppScope((event: KeyboardEvent) => {
      if (isSceneParked()) return;
      dispatchSceneShortcuts(event, "dom-action");
    });

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
