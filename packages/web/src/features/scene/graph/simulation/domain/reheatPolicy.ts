/** Delta-scaled structure reheat: alpha injection on a topology rebuild is proportional
 *  to how much of the scene changed, so a 3-leaf collapse doesn't reheat like a full load. */
export interface StructureDelta {
  added: number;
  removed: number;
  total: number;
}

export const STRUCTURE_HEAT_MIN = 0.08;
export const STRUCTURE_HEAT_MAX = 0.4;
/** Delta ratio at (and above) which the reheat saturates to STRUCTURE_HEAT_MAX. */
const STRUCTURE_HEAT_FULL_RATIO = 0.3;

export const computeStructureHeat = (delta: StructureDelta | undefined): number => {
  if (!delta) return STRUCTURE_HEAT_MAX;
  const ratio = Math.min(
    1,
    (delta.added + delta.removed) / Math.max(1, delta.total),
  );
  const t = Math.min(1, ratio / STRUCTURE_HEAT_FULL_RATIO);
  return STRUCTURE_HEAT_MIN + (STRUCTURE_HEAT_MAX - STRUCTURE_HEAT_MIN) * t;
};
