import type { SimulationStoreState } from "@/features/scene/graph/simulation/state/simulationStore";

export type SimulationStatePatch =
  | SimulationStoreState
  | Partial<SimulationStoreState>;

export type SimulationStateUpdater = (
  state: SimulationStoreState
) => SimulationStatePatch;

export type SimulationStateUpdate =
  | SimulationStatePatch
  | SimulationStateUpdater;

export type SimulationSetState = (partial: SimulationStateUpdate) => void;
export type SimulationGetState = () => SimulationStoreState;
