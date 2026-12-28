export const toFiniteNumber = (value: unknown, fallback: number): number =>
  Number.isFinite(value) ? Number(value) : fallback;

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
