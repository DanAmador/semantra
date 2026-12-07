import { EffectComposer } from "@react-three/postprocessing";
import { Suspense } from "react";

/**
 * The scene's frame owner, with no effects (#128). The paper canvas has no
 * glow: bloom would wash the whole page white, and the ink dots need none.
 *
 * The composer still mounts because it owns the frame: it renders the scene at
 * render priority 1, which the view cube's HUD (priority 2) draws over, and it
 * keeps the renderer's tone mapping off. With no effects its single render pass
 * draws straight to the canvas, antialiased by the canvas itself, so it holds
 * no multisampled buffer of its own. Custom shader materials therefore write
 * their own output colour space (`#include <colorspace_fragment>`).
 */
export const PostProcessing = () => {
  return (
    <Suspense fallback={null}>
      {/* Its props type requires children; an empty fragment adds no pass. */}
      <EffectComposer multisampling={0}>
        <></>
      </EffectComposer>
    </Suspense>
  );
};
