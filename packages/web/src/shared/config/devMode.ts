import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { inAppScope } from "@/shared/host/appScope";
import { followStorage, savedJson } from "@/shared/host/hostStorage";
import { isEditableTarget } from "@/shared/lib/dom";

export const DEV_MODE_STORAGE_KEY = "semantra.devMode";

/**
 * What an unset Developer tools reads as (spec R29): on in a development build, off in a public
 * one and under vitest, so tests start as a public build does. A stored value always wins.
 */
export const devModeDefaultFor = (env: { DEV: boolean; MODE: string }): boolean => env.DEV && env.MODE !== "test";

export const DEV_MODE_DEFAULT = devModeDefaultFor(import.meta.env);

interface DevModeState {
  devMode: boolean;
  setDevMode: (devMode: boolean) => void;
  /** The perf metrics overlay. Session only (not persisted); dev mode off turns it off. */
  perfOverlayEnabled: boolean;
  setPerfOverlayEnabled: (enabled: boolean) => void;
}

export const createDevModeStore = () =>
  create<DevModeState>()(
    persist(
      (set) => ({
        devMode: DEV_MODE_DEFAULT,
        setDevMode: (devMode) => set({ devMode }),
        perfOverlayEnabled: false,
        setPerfOverlayEnabled: (perfOverlayEnabled) => set({ perfOverlayEnabled }),
      }),
      {
        name: DEV_MODE_STORAGE_KEY,
        storage: savedJson(),
        partialize: (state) => ({ devMode: state.devMode }),
      }
    )
  );

export const useDevModeStore = createDevModeStore();
followStorage(useDevModeStore);

export const DevModeHotkey = () => {
  useEffect(() => {
    const handleKeyDown = inAppScope((event: KeyboardEvent) => {
      if (event.repeat || isEditableTarget(event.target)) return;
      if (!event.ctrlKey || !event.shiftKey || event.key.toLowerCase() !== "d") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const { devMode, setDevMode } = useDevModeStore.getState();
      setDevMode(!devMode);
    });

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  return null;
};

export const DevModeEffects = () => {
  const devMode = useDevModeStore((state) => state.devMode);

  useEffect(() => {
    if (devMode) return;

    const { perfOverlayEnabled, setPerfOverlayEnabled } = useDevModeStore.getState();
    if (perfOverlayEnabled) {
      setPerfOverlayEnabled(false);
    }
  }, [devMode]);

  return null;
};
