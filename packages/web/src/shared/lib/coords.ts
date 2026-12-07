import { Vector2, Vector3, type Camera, type Raycaster } from "three";

const ndcFromClient = (
  clientX: number,
  clientY: number,
  element: HTMLElement,
  out: Vector2 = new Vector2(),
) => {
  const rect = element.getBoundingClientRect();
  const width = rect.width || 1;
  const height = rect.height || 1;
  const x = ((clientX - rect.left) / width) * 2 - 1;
  const y = -((clientY - rect.top) / height) * 2 + 1;
  out.set(x, y);
  return out;
};

const ndcFromOffset = (
  offsetX: number,
  offsetY: number,
  element: HTMLElement,
  out: Vector2 = new Vector2(),
) => {
  const width = element.clientWidth || 1;
  const height = element.clientHeight || 1;
  const x = (offsetX / width) * 2 - 1;
  const y = -(offsetY / height) * 2 + 1;
  out.set(x, y);
  return out;
};

export const setRayFromClient = (
  clientX: number,
  clientY: number,
  camera: Camera,
  raycaster: Raycaster,
  element: HTMLElement,
  out: Vector2 = new Vector2(),
) => {
  const ndc = ndcFromClient(clientX, clientY, element, out);
  raycaster.setFromCamera(ndc, camera);
  return ndc;
};

export const setRayFromOffset = (
  offsetX: number,
  offsetY: number,
  camera: Camera,
  raycaster: Raycaster,
  element: HTMLElement,
  out: Vector2 = new Vector2(),
) => {
  const ndc = ndcFromOffset(offsetX, offsetY, element, out);
  raycaster.setFromCamera(ndc, camera);
  return ndc;
};

export const worldFromRay = (
  ray: { origin: Vector3; direction: Vector3 },
  distance: number,
  out: Vector3 = new Vector3(),
) => {
  out.copy(ray.origin).addScaledVector(ray.direction, distance);
  return out;
};

export const worldFromRaycaster = (
  raycaster: Raycaster,
  distance: number,
  out: Vector3 = new Vector3(),
) => worldFromRay(raycaster.ray, distance, out);
