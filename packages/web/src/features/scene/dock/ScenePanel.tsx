import { createContext, useContext, useLayoutEffect, useRef } from "react";

/** The one element the Scene is rendered into (spec §3, R2). Created once by `DockedSceneLayout`. */
export const SceneHostContext = createContext<HTMLElement | null>(null);

/**
 * dockview's "scene" panel: an empty slot that adopts the Scene host. Whatever dockview does to
 * this panel (a fromJSON, a rebuild), the Scene's React tree lives in the host and never remounts.
 */
export const ScenePanel = () => {
  const host = useContext(SceneHostContext);
  const slotRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!host || !slot) return;
    slot.appendChild(host);
    return () => {
      if (host.parentElement === slot) slot.removeChild(host);
    };
  }, [host]);
  return <div ref={slotRef} data-scene-slot="" className="h-full w-full" />;
};
