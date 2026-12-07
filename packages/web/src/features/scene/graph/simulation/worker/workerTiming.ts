/**
 * The physics worker's fixed step: one simulation tick per 1/60 s. Shared by
 * the worker loop and by main-thread code that converts pointer motion (world
 * units per ms) into simulation velocities (world units per tick).
 */
export const SIM_STEP_MS = 1000 / 60;
