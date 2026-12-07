import { clamp } from "@/shared/lib/math";

const DEFAULT_HOPS = 2;
const MIN_HOPS = 0;
const MAX_HOPS = 6;

export const clampProjectionHops = (value: number) =>
  clamp(Math.round(value), MIN_HOPS, MAX_HOPS);

export type ProjectionMode = "off" | "dim" | "hide";

export const getProjectionHopBounds = () => ({
  min: MIN_HOPS,
  max: MAX_HOPS,
});

export const getDefaultProjectionHops = () => DEFAULT_HOPS;
