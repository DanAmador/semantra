export interface NodePositionReader {
  read(index: number): readonly [x: number, y: number, z: number] | null;
}

// Reads coordinates from the latest GPU render positions buffer, falling back to simulation layout coordinates.
export function resolveNodePositionReader(
  latestPositions: Float32Array | null,
  simulationPositions: Float32Array | null,
  stride = 4
): NodePositionReader {
  const positions = (latestPositions && latestPositions.buffer.byteLength > 0)
    ? latestPositions
    : simulationPositions;

  return {
    read(index: number) {
      if (!positions || index < 0 || (index + 1) * stride > positions.length) {
        return null;
      }
      const offset = index * stride;
      return [positions[offset], positions[offset + 1], positions[offset + 2]] as const;
    }
  };
}
