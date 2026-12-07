import { Color } from "three";

const scratch = new Color();
const scratchB = new Color();

export const parseColorHex = (value: unknown): number | null => {
  try {
    if (typeof value === "number" && Number.isFinite(value)) {
      return scratch.setHex(value).getHex();
    }
    if (typeof value === "string") {
      const normalized = value.trim();
      if (!normalized) return null;
      // `0x`-prefixed hex isn't understood by THREE.Color.set (warns "Unknown color" and
      // leaves scratch stale), so parse it as a number ourselves to keep the round-trip lossless.
      if (/^0x[0-9a-f]+$/i.test(normalized)) {
        const parsed = Number.parseInt(normalized.slice(2), 16);
        return Number.isFinite(parsed) ? scratch.setHex(parsed).getHex() : null;
      }
      return scratch.set(normalized).getHex();
    }
    return scratch.set(value as never).getHex();
  } catch {
    return null;
  }
};

export const toCssString = (value: number) =>
  `#${scratch.setHex(value).getHexString()}`;

export const toHexString = (value: number) =>
  `0x${scratch.setHex(value).getHexString()}`;

export const colorDistance = (a: number, b: number) => {
  scratch.setHex(a).sub(scratchB.setHex(b));
  return scratch.r * scratch.r + scratch.g * scratch.g + scratch.b * scratch.b;
};
