import { useLayoutEffect, useRef } from "react";

import { useViewCubeSlotStore } from "./viewCubeSlotStore";

import { SCENE_ZONE_ATTR, SCENE_ZONES_ATTR } from "@/features/shell/zones/sceneZones";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/** The cube's box: its 46px faces tumble through about 80px, plus a small gutter. */
export const VIEW_CUBE_BOX_PX = 92;

/**
 * An empty, reserved box under the toolbar where the view cube draws. It
 * publishes its centre (relative to the scene) so the cube lands exactly here,
 * and, being real layout, it keeps the docked panels from sliding under it.
 */
export const ViewCubeSlot = () => {
  const ref = useRef<HTMLDivElement>(null);
  const isTwoD = useSimulationConfigStore((s) => s.projectionFrame !== null);
  const setAnchor = useViewCubeSlotStore((s) => s.setAnchor);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const scene = node.closest<HTMLElement>(`[${SCENE_ZONES_ATTR}]`) ?? node.parentElement;
    if (!scene) return;

    const publish = () => {
      const slot = node.getBoundingClientRect();
      const host = scene.getBoundingClientRect();
      // The cube's own box is the slot's top square; in 2D the ring sits below it.
      setAnchor({
        x: Math.round(slot.left - host.left + slot.width / 2),
        y: Math.round(slot.top - host.top + VIEW_CUBE_BOX_PX / 2),
      });
    };
    publish();

    if (typeof ResizeObserver === "undefined") {
      return () => setAnchor(null);
    }
    const observer = new ResizeObserver(publish);
    observer.observe(scene);
    // The slot sits under the toolbar, so it moves whenever its zone (the
    // toolbar's column) changes height, even with the scene the same size.
    const zone = node.closest<HTMLElement>(`[${SCENE_ZONE_ATTR}]`);
    if (zone) observer.observe(zone);
    if (node.parentElement) observer.observe(node.parentElement);
    return () => {
      observer.disconnect();
      setAnchor(null);
    };
  }, [isTwoD, setAnchor]);

  if (isTwoD) return null;

  return <div ref={ref} aria-hidden="true" style={{ width: VIEW_CUBE_BOX_PX, height: VIEW_CUBE_BOX_PX }} />;
};
