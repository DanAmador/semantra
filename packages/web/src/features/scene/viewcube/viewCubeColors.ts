import type { CubeFace } from "./viewCubeMath";

import type { SceneTheme } from "@/features/scene/canvas/sceneTheme";

export interface ViewCubeColors {
  /** Flat per-face colours: a slight per-axis lightness step fakes a lit cube (no lights in the HUD). */
  faces: Readonly<Record<CubeFace, string>>;
  /** A face or the back-to-3D ring under the pointer. */
  hover: string;
  /** The silhouette: it must stand off the faces, or the cube vanishes at an axis-aligned view. */
  edge: string;
  /** The small back-to-3D ring below the cube in 2D, at rest. */
  backTo3D: string;
}

/**
 * The view cube's colours on a scene theme (#131), from the theme's chrome
 * ramp: -y the first step, +y the fifth, the same order in both themes. On
 * paper this is exactly the paper look's cube; on the dark canvas the faces
 * are dark steps with a lighter silhouette.
 */
export const viewCubeColors = (theme: SceneTheme): ViewCubeColors => ({
  faces: {
    "-y": theme.ramp[950],
    "-z": theme.ramp[900],
    "-x": theme.ramp[800],
    "+z": theme.ramp[700],
    "+x": theme.ramp[600],
    "+y": theme.ramp[500],
  },
  hover: theme.hoverTint,
  edge: theme.ramp[400],
  backTo3D: theme.ramp[600],
});
