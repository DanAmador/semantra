/**
 * GLSL: how wide a route's ribbon draws (#236), shared by the visible link shader and the picking
 * pass so a route is hit where it is drawn. Expects `projectionMatrix` in scope.
 *
 * `routeWorldPerPixel` is how many world units one pixel of the buffer spans at a point in view
 * space (`worldUnitsPerPixel` in `screenRadiusFloor.ts`, on the GPU), 0 while the viewport's height
 * is not known. Works for both lenses: clip `w` is the depth in perspective and 1 in orthographic.
 *
 * `routeRibbonWidth` is the whole ribbon, outline included: the signal core is the link's world
 * width or the floor on screen, whichever is wider, and the paper band adds `outlinePx` on each
 * side. `floorPx`, `outlinePx` and `viewportHeightPx` are in the same pixels, so the result in
 * world units is the same for any pixel ratio.
 */
export const ROUTE_RIBBON_GLSL = /* glsl */ `
  float routeWorldPerPixel(vec4 viewPos, float viewportHeightPx) {
    if (viewportHeightPx <= 0.0) return 0.0;
    float w = max((projectionMatrix * viewPos).w, 1e-6);
    return 2.0 * w / (projectionMatrix[1][1] * viewportHeightPx);
  }

  float routeRibbonWidth(float width, float worldPerPx, float floorPx, float outlinePx) {
    return max(width, floorPx * worldPerPx) + 2.0 * outlinePx * worldPerPx;
  }
`;
