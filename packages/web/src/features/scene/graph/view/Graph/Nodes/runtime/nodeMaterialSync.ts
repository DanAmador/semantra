import type { Material } from "three";

import { InstancedNodesMaterial } from "../InstancedNodesMaterial";
import type { NodeGpuPool } from "../NodeGpuPool";

export function syncInstancedNodeMaterialUniforms(
  material: Material | undefined,
  pool: NodeGpuPool
): void {
  if (
    material &&
    material instanceof InstancedNodesMaterial &&
    material.uniforms
  ) {
    material.uniforms.nodeOpacityTexture.value = pool.positionTexture;
    material.uniforms.nodeOpacityTextureSize.value = pool.textureSize;
    material.uniforms.nodeEmissiveTexture.value = pool.emissiveTexture;
  }
}
