import { useMemo } from "react";
import { BoxGeometry, MeshBasicMaterial } from "three";

interface LabelHitAreaProps {
  scale: number;
  fontSize?: number;
  /** Padding around the text, in world units. */
  padding?: number;
}

// Invisible hit area around labels for consistent interaction even when clicking between glyphs; sized from scale/fontSize/padding.
export const LabelHitArea = ({
  scale,
  fontSize = 30,
  padding = 5,
}: LabelHitAreaProps) => {
  const width = useMemo(() => {
    // Rough approximation: most labels fit within 10x the fontSize.
    return (fontSize * 10 + padding * 2) * scale;
  }, [fontSize, padding, scale]);

  const height = useMemo(() => {
    return (fontSize + padding * 2) * scale;
  }, [fontSize, padding, scale]);

  const geometry = useMemo(() => new BoxGeometry(width, height, 0.1), [width, height]);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        visible: false,
        depthTest: false,
        depthWrite: false,
      }),
    []
  );

  return <mesh geometry={geometry} material={material} renderOrder={99} />;
};



