import { Billboard, Text } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useRef } from "react";
import type { Group } from "three";

import { LABEL_FONT_URL, labelText } from "./labelFont";
import {
  nodeStatusMarkerKey,
  selectNodeStatusMarkers,
  statusMarkerColors,
  type NodeStatusMarkerKey,
} from "./nodeStatusMarkers";
import { worldUnitsPerScreenPixel } from "./screenScale";

import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";

const STATUS_SCREEN_PX = 16;
const STATUS_WORLD_HEIGHT = 18;

// Always-visible, query-witnessed node state markers; kept separate from labels since these must survive hidden/decluttered labels.
export const NodeStatusOverlay = () => {
  const markers = useQueryProjection(selectNodeStatusMarkers);
  const markerRefs = useRef(new Map<NodeStatusMarkerKey, Group>());
  const markersRef = useRef(markers);
  const { nodeGpuPoolRef } = useGraphRenderRuntime();
  const { color, outlineColor } = statusMarkerColors(useSceneTheme());

  useEffect(() => {
    markersRef.current = markers;
    const active = new Set(markers.map(nodeStatusMarkerKey));
    markerRefs.current.forEach((_, key) => {
      if (!active.has(key)) markerRefs.current.delete(key);
    });
  }, [markers]);

  const setMarkerRef = useCallback((key: NodeStatusMarkerKey, group: Group | null) => {
    if (group) markerRefs.current.set(key, group);
    else markerRefs.current.delete(key);
  }, []);

  useFrame(({ camera, size }) => {
    const pool = nodeGpuPoolRef.current;
    const data = pool.positionData;
    for (const marker of markersRef.current) {
      const key = nodeStatusMarkerKey(marker);
      const group = markerRefs.current.get(key);
      const slot = pool.getSlot(marker.nodeId);
      if (!group || slot === undefined) {
        if (group) group.visible = false;
        continue;
      }
      const offset = slot * 4;
      const x = data[offset] ?? 0;
      const y = data[offset + 1] ?? 0;
      const z = data[offset + 2] ?? 0;
      const distance = Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z);
      const worldUnitsPerPixel = worldUnitsPerScreenPixel(camera, distance, size.height);
      const scale = (STATUS_SCREEN_PX * worldUnitsPerPixel) / STATUS_WORLD_HEIGHT;
      group.visible = true;
      group.position.set(
        x + marker.horizontalOffset * scale,
        y + marker.verticalOffset * scale,
        z
      );
      group.scale.setScalar(scale);
    }
  });

  return (
    <>
      {markers.map((marker) => {
        const key = nodeStatusMarkerKey(marker);
        return (
          <group key={key} ref={(group) => setMarkerRef(key, group)}>
            <Billboard>
              <Text
                font={LABEL_FONT_URL}
                fontSize={STATUS_WORLD_HEIGHT}
                color={color}
                outlineWidth={1.4}
                outlineColor={outlineColor}
                renderOrder={4}
                anchorX="center"
                anchorY="middle"
              >
                {labelText(marker.text)}
              </Text>
            </Billboard>
          </group>
        );
      })}
    </>
  );
};
