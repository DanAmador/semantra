import { serializeWorkspace, type WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { BUILT_IN_PRESETS } from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";

const BUILT_IN_PRESET_IDS: ReadonlySet<string> = new Set(BUILT_IN_PRESETS.map((preset) => preset.id));

/**
 * The Scene's doc with its physics mode (owner ruling 2026-10-06: a saved Workspace and a share
 * link keep the layout they were made in, Real places say). Written here, not in
 * `serializeWorkspace`: the simulation store is a feature's, and `entities/` imports no feature.
 * Only a built-in mode is kept; a preset of the person's own lives in their browser only.
 */
export const serializeWorkspaceWithPhysics = (): WorkspaceDocV1 => {
  const doc = serializeWorkspace();
  const { activePresetId } = useSimulationStore.getState();
  return BUILT_IN_PRESET_IDS.has(activePresetId) ? { ...doc, simulationPresetId: activePresetId } : doc;
};

/**
 * Switches to the doc's physics mode, before its queries re-run, so the nodes arrive in that
 * layout (Real places seeds each new node at its own place). A doc without one, or with one this
 * build doesn't have, leaves the mode as it is.
 */
export const applyWorkspacePhysics = (doc: WorkspaceDocV1): void => {
  const presetId = doc.simulationPresetId;
  if (!presetId || !BUILT_IN_PRESET_IDS.has(presetId)) return;
  useSimulationStore.getState().applyPreset(presetId, "import");
};
