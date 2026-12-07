export type SimulationUpdateChannel =
  | "topology"
  | "forcePlan"
  | "runtime"
  | "constraints"
  | "positions"
  | "control";

export interface SimulationRevisionVector {
  generation: number;
  topology: number;
  forcePlan: number;
  runtime: number;
  constraints: number;
}

export interface SimulationUpdateEnvelope<
  TChannel extends SimulationUpdateChannel,
  TPayload,
> {
  channel: TChannel;
  revisions: SimulationRevisionVector;
  payload: TPayload;
}

export const createSimulationRevisionVector = ({
  generation,
  topology = generation,
  forcePlan = 0,
  runtime = 0,
  constraints = 0,
}: {
  generation: number;
  topology?: number;
  forcePlan?: number;
  runtime?: number;
  constraints?: number;
}): SimulationRevisionVector => ({
  generation,
  topology,
  forcePlan,
  runtime,
  constraints,
});

export const createSimulationUpdateEnvelope = <
  TChannel extends SimulationUpdateChannel,
  TPayload,
>({
  channel,
  revisions,
  payload,
}: {
  channel: TChannel;
  revisions: SimulationRevisionVector;
  payload: TPayload;
}): SimulationUpdateEnvelope<TChannel, TPayload> => ({
  channel,
  revisions,
  payload,
});

export const isStaleGeneration = (
  revisions: Pick<SimulationRevisionVector, "generation">,
  activeGeneration: number,
) => revisions.generation !== activeGeneration;

export const isStaleRevision = (
  nextRevision: number,
  activeRevision: number,
) => nextRevision <= activeRevision;

export const isRuntimeUnavailableForForcePlan = (
  forcePlanRevisions: Pick<SimulationRevisionVector, "runtime">,
  activeRuntimeRevision: number,
) => forcePlanRevisions.runtime > activeRuntimeRevision;
