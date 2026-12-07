import { InstancedBufferAttribute, type InstancedMesh } from "three";

const grown = (old: InstancedBufferAttribute, capacity: number): InstancedBufferAttribute => {
  const array = new Float32Array(capacity * old.itemSize);
  array.set(old.array as Float32Array);
  const next = new InstancedBufferAttribute(array, old.itemSize);
  next.setUsage(old.usage);
  next.needsUpdate = true;
  return next;
};

/**
 * Makes room for `capacity` instances in a mesh that was built for fewer (the GPU node pool grew).
 * The instance matrices and colours written so far are kept. Growth is rare; the copy is one-off.
 * The caller writes every instance again and sets the mesh's `count`.
 */
export function resizeInstancedMesh(mesh: InstancedMesh, capacity: number): void {
  if (mesh.instanceMatrix.count >= capacity) return;

  // Lets the renderer free the GPU buffers of the old attributes; it takes the new ones up on the next draw.
  mesh.dispose();
  mesh.instanceMatrix = grown(mesh.instanceMatrix, capacity);
  if (mesh.instanceColor) mesh.instanceColor = grown(mesh.instanceColor, capacity);
}
