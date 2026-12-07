import { useMemo } from "react";
import { Shape, ShapeGeometry } from "three";

/** drei/troika Text mesh; `textRenderInfo.blockBounds` = [minX, minY, maxX, maxY]. */
export interface TroikaTextMesh {
  textRenderInfo?: { blockBounds?: ArrayLike<number> };
}

// Builds a rounded-rectangle shape centered at the origin, used for the label's "glass pill" background and border ring.
const createRoundedRectShape = (
  width: number,
  height: number,
  radius: number,
): Shape => {
  const shape = new Shape();
  const halfW = width / 2;
  const halfH = height / 2;
  const r = Math.min(radius, halfW, halfH);
  shape.moveTo(-halfW + r, -halfH);
  shape.lineTo(halfW - r, -halfH);
  shape.absarc(halfW - r, -halfH + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(halfW, halfH - r);
  shape.absarc(halfW - r, halfH - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-halfW + r, halfH);
  shape.absarc(-halfW + r, halfH - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-halfW, -halfH + r);
  shape.absarc(-halfW + r, -halfH + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
};

/** Memoized "glass pill" geometry pair: a rounded-rect background and a thin border ring
 * (outer rounded rect with the pill cut out as a hole). Shared by the label and description pills. */
export const useGlassPillGeometries = (
  width: number,
  height: number,
  radius: number,
  borderWidth: number,
): { backgroundGeometry: ShapeGeometry; borderGeometry: ShapeGeometry } => {
  const backgroundGeometry = useMemo(
    () => new ShapeGeometry(createRoundedRectShape(width, height, radius)),
    [width, height, radius],
  );
  const borderGeometry = useMemo(() => {
    const inset = borderWidth;
    const outer = createRoundedRectShape(
      width + inset * 2,
      height + inset * 2,
      radius + borderWidth,
    );
    outer.holes.push(createRoundedRectShape(width, height, radius));
    return new ShapeGeometry(outer);
  }, [width, height, radius, borderWidth]);
  return { backgroundGeometry, borderGeometry };
};
