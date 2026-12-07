import { useEffect } from "react";

import { dispatchSceneShortcuts } from "@/features/interaction/adapters/sceneShortcuts";
import { isSceneParked } from "@/features/scene/state/sceneSessionStore";
import { inAppScope } from "@/shared/host/appScope";

/**
 * Dispatches the `engine-intent` rows of `SCENE_SHORTCUTS` (e.g. Escape ->
 * clear) into the interaction hub. Input-element keystrokes are ignored;
 * see `isShortcutInputTarget` in `sceneShortcuts.ts`.
 */
export const useKeyboardAdapter = () => {
  useEffect(() => {
    const handleKeyDown = inAppScope((event: KeyboardEvent) => {
      if (isSceneParked()) return;
      dispatchSceneShortcuts(event, "engine-intent");
    });

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, []);
};
