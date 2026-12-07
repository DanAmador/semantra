import { Box, CircleDot, FolderTree, Layers, SlidersHorizontal, Zap, type LucideIcon } from "lucide-react";

import type { SimulationPreset } from "@/shared/types/simulation";

/** Each layout preset's icon, for the layout corner and its "More layouts" menu. */
export const PRESET_ICONS = {
  radial: CircleDot,
  cluster: Layers,
  force: Zap,
  tree: FolderTree,
  placed: Box,
  custom: SlidersHorizontal,
} as const satisfies Record<string, LucideIcon>;

export const presetIcon = (preset: Pick<SimulationPreset, "iconKey">): LucideIcon =>
  PRESET_ICONS[(preset.iconKey ?? "custom") as keyof typeof PRESET_ICONS] ?? PRESET_ICONS.custom;
