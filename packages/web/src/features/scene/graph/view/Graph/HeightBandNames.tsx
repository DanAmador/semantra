import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Vector3 } from "three";

import { useGraphStore } from "@/entities/brain/store";
import { subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { heightLayoutFor, type HeightBand } from "@/features/scene/graph/simulation/lib/heightBy";
import { useSimulationConfigStore } from "@/shared/store";

/** "5 · Hubs". */
export const bandNameText = (band: Pick<HeightBand, "level" | "name">): string => `${band.level} · ${band.name}`;

/**
 * Writes one name per band, pinned to the left edge at its band's middle (`screenYOf`, CSS px from
 * the top); a band whose middle is off screen hides its name. Imperative, like the Group names'
 * layer: the names move with the camera every frame it moves.
 */
export const writeBandNames = (
  root: HTMLElement,
  bands: readonly HeightBand[],
  screenYOf: (band: HeightBand) => number,
  height: number,
): void => {
  while (root.children.length > bands.length) root.lastElementChild!.remove();
  bands.forEach((band, index) => {
    let element = root.children[index] as HTMLElement | undefined;
    if (!element) {
      element = document.createElement("div");
      Object.assign(element.style, {
        position: "absolute",
        left: "8px",
        top: "0",
        padding: "2px 8px",
        borderRadius: "6px",
        background: "var(--height-band-plate)",
        font: "500 12px/1.4 system-ui, sans-serif",
        whiteSpace: "nowrap",
      });
      element.append(document.createElement("span"), document.createElement("span"));
      (element.lastChild as HTMLElement).style.opacity = "0.6";
      (element.lastChild as HTMLElement).style.marginLeft = "6px";
      root.appendChild(element);
    }
    const [name, count] = [element.firstChild as HTMLElement, element.lastChild as HTMLElement];
    const text = bandNameText(band);
    if (name.textContent !== text) name.textContent = text;
    if (count.textContent !== String(band.count)) count.textContent = String(band.count);
    const y = screenYOf(band);
    element.style.transform = `translateY(calc(${Math.round(y)}px - 50%))`;
    element.style.visibility = y >= 0 && y <= height ? "visible" : "hidden";
  });
};

/**
 * Height by role's band names (semantra/obsidian-demo/145): "5 · Hubs 12" and the rest, on a
 * translucent plate at the Scene's left edge, each at its band's height on screen. Scene chrome over
 * the canvas that follows the camera; it lets every pointer through.
 */
export const HeightBandNames = () => {
  const gl = useThree((state) => state.gl);
  const on = useSimulationConfigStore((state) => state.heightBy?.by === "role");
  const brain = useGraphStore((state) => state.brain);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const spot = useRef(new Vector3());

  useEffect(() => {
    const parent = gl.domElement.parentElement;
    if (!on || !parent) return;
    const root = document.createElement("div");
    root.dataset.heightBandNames = "";
    Object.assign(root.style, { position: "absolute", inset: "0", overflow: "hidden", pointerEvents: "none" });
    const unsubscribe = subscribeSceneTheme((theme) => {
      root.style.color = theme.ink;
      root.style.setProperty("--height-band-plate", `color-mix(in srgb, ${theme.background} 72%, transparent)`);
    });
    parent.appendChild(root);
    rootRef.current = root;
    return () => {
      unsubscribe();
      root.remove();
      rootRef.current = null;
    };
  }, [gl, on]);

  useFrame(({ camera, size }) => {
    const root = rootRef.current;
    if (!root) return;
    const { bands } = heightLayoutFor(brain, { by: "role" });
    writeBandNames(
      root,
      bands,
      (band) => {
        spot.current.set(0, (band.top + band.bottom) / 2, 0).project(camera);
        return ((1 - spot.current.y) / 2) * size.height;
      },
      size.height,
    );
  });

  return null;
};
