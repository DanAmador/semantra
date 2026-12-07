import { useSceneTheme } from "./useSceneTheme";

/**
 * Directional key light gives instanced nodes their 3D sphere shading; ambient fills
 * shadows. The backdrop follows the active theme (#131), paper or ink, with no reload.
 *
 * No fog: its density was in world units, and a phone's Fit stands the camera some
 * 10 000 units back (a portrait screen sees little across), where it washed nearly
 * every node into the backdrop. Perspective and the dots' shading carry depth.
 */
export const SceneLighting = () => {
  const { background } = useSceneTheme();
  return (
    <>
      <color attach="background" args={[background]} />
      <ambientLight intensity={0.2} />
      <directionalLight position={[1, 1.5, 1]} intensity={1.2} />
    </>
  );
};
