import {
  ClampToEdgeWrapping,
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
} from "three";

// Square RGBA float DataTexture with nearest-neighbour filtering and clamped wrapping, the setup every GPU node data texture uses. `data` must be `size * size * 4` floats.
export const createNearestFloatTexture = (
  data: Float32Array,
  size: number,
): DataTexture => {
  const texture = new DataTexture(data, size, size, RGBAFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
};

// Gives a texture made by `createNearestFloatTexture` new, larger data (`size * size * 4` floats) without changing its identity, so everything holding it (uniforms, the edge and territory passes) keeps a valid texture. Disposing drops the GPU copy, whose storage is fixed in size; the next draw allocates and uploads the new one.
export const resizeNearestFloatTexture = (
  texture: DataTexture,
  data: Float32Array,
  size: number,
): void => {
  texture.image = { data, width: size, height: size };
  texture.dispose();
  texture.needsUpdate = true;
};
